import { expect, test, vi } from 'vite-plus/test';

import { sceneGrids, type GridFieldObject } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { readHeatPump } from '../model/heat-pump';
import {
  circuitInputs,
  coilCurve,
  cutaway,
  degrees,
  heatPumpSceneCatalogue,
  mistakeTexts,
  pumpBalance,
  pumpMistake,
  pumpPlates,
  settledCircuit,
  type CurvePoint,
  type PumpState,
} from '../model/heat-pump-scene';
import { resolveChoice, resolveSlider, setsItself, type SceneControlChange } from '../model/scene-controls';
import { createHeatPumpAdapter } from '../runtime/heat-pump-grid';
import type { WebGpuContext } from '../runtime/webgpu-context';

const scene = createFieldScene('fridge-cycle'),
  circuit = (from: typeof scene.document): GridFieldObject =>
    sceneGrids(from).find(({ node }) => node.grid.solver === 'heat-pump')!.node,
  opened = circuit(scene.document);
// Of the GPU the adapter only takes a place to write its temperatures to.
function run() {
  let written = new Float32Array();
  const gpu = {
      queue: {
        writeBuffer: (_: unknown, __: number, values: Float32Array<ArrayBuffer>) => (written = values),
      },
    },
    adapter = createHeatPumpAdapter({ device: { gpu } } as unknown as WebGpuContext, opened);
  return {
    adapter,
    state: () => adapter.heatPump!.state,
    written: () => written,
    set: (params: Readonly<Record<string, number>>) =>
      adapter.update({ ...opened, grid: { ...opened.grid, params: { ...opened.grid.params, ...params } } }),
    seconds: (count: number) => {
      for (let k = 0; k < 20 * count; k++) {
        adapter.advance(1 / 20, {} as GPUBuffer, 0);
      }
    },
  };
}

const water = { heats: 0, waterIn: 30, waterOut: 35 };
const changed = (params: Readonly<Record<string, number>>) => ({ ...opened.grid.params, ...params });
const plate = (state: PumpState, what: string) =>
  pumpPlates(state).find((each) => each.what === what || each.value.startsWith(what))!.value;

test('it opens as it runs, and what it takes in and what drives it is what it gives off', () => {
  const { state, adapter, written } = run(),
    balance = pumpBalance(state().reading);
  expect(balance.settled).toBe(true);
  expect(balance.out).toBeCloseTo(balance.into + balance.drive, 6);
  expect(balance.efficiency).toBeCloseTo(4.5, 1);
  expect(plate(state(), 'water out')).toBe(degrees(35));
  expect(state().litres).toBeGreaterThan(12);
  expect(state().litres).toBeLessThan(17);
  // The Probe reads the propane in the coils, and the water or the air beside them.
  adapter.advance(1 / 20, {} as GPUBuffer, 0);
  const { nodes } = adapter,
    { width, height, warm, cold, coil, water } = cutaway,
    at = (x: number, y: number) =>
      written()[Math.floor((y / height) * nodes[1]) * nodes[0] + Math.floor((x / width) * nodes[0])];
  expect(at(coil.left + 100, cold)).toBeCloseTo(state().reading.evaporator.boiling, 0);
  expect(at(150, water.y)).toBe(30);
  expect(at(1650, water.y)).toBeCloseTo(35, 0);
  const beside = at(800, warm - 65);
  expect(beside).toBeGreaterThan(31);
  expect(beside).toBeLessThan(34);
  expect(at(800, 960)).toBe(7);
});

test('the pump finds the flow for the water that is asked for, or says that it cannot', () => {
  const circuit = (params: Readonly<Record<string, number>>) => {
    const all = changed(params),
      settled = settledCircuit(all),
      reading = readHeatPump(settled.pump, circuitInputs(all, settled.litres));
    return { litres: settled.litres, reading, wrong: pumpMistake(reading, settled, all, undefined) };
  };
  const [floor, radiator] = [water, { heats: 1, waterIn: 47, waterOut: 55 }].map(circuit);
  expect(floor.reading.leaving.indoor).toBeCloseTo(35, 0);
  expect(radiator.reading.leaving.indoor).toBeCloseTo(55, 0);
  expect(radiator.reading.efficiency).toBeLessThan(0.75 * floor.reading.efficiency);
  // From one end of what it can do to the other.
  expect(circuit({ waterIn: 20, waterOut: 60 }).wrong).toBe('slowest');
  expect(circuit({ waterIn: 30, waterOut: 31 }).wrong).toBe('fastest');
  const [little, much] = [5, 30].map((flow) => circuit({ pump: 0, flow }));
  expect(little.reading.leaving.indoor).toBeGreaterThan(much.reading.leaving.indoor + 8);
  expect(little.wrong).toBeUndefined();
});

test('while it changes it says what it keeps, and its efficiency waits', () => {
  const machine = run();
  machine.set({ heats: 1, waterIn: 47, waterOut: 55 });
  machine.seconds(4);
  const soon = pumpBalance(machine.state().reading);
  expect(soon.settled).toBe(false);
  expect(soon.keeps).toBeGreaterThan(1);
  machine.seconds(50);
  expect(pumpBalance(machine.state().reading).settled).toBe(true);
});

test.each([
  ['warm', 0],
  ['cold', 0],
  ['warm', 2],
] as const)('the propane is never on the wrong side of what passes it: %s side, heats %i', (which, heats) => {
  const machine = run();
  machine.set({ heats });
  machine.seconds(60);
  const { propane, passing, wet, dry } = coilCurve(machine.state(), which === 'warm'),
    at = (points: readonly CurvePoint[], share: number) => {
      const k = Math.max(
          1,
          points.findIndex(([place]) => place >= share),
        ),
        [a, b] = [points[k - 1], points[k]];
      return a[1] + ((share - a[0]) / (b[0] - a[0] || 1)) * (b[1] - a[1]);
    };
  for (let share = 0.1; share < 0.95; share += 0.05) {
    const over = at(propane, share) - at(passing, share);
    expect(which === 'warm' ? over : -over).toBeGreaterThan(0);
  }
  expect(wet).toBeLessThan(dry);
});

test('each way to run it wrong brings its label, and setting it right takes the label away', () => {
  const machine = run(),
    shown = () => machine.state().mistake;
  machine.seconds(1);
  expect(shown()).toBeUndefined();
  machine.set({ auto: 0, valve: 1 });
  machine.seconds(15);
  expect(shown()).toBe('liquid');
  expect(mistakeTexts[shown()!][1]).toContain('Liquid in the compressor');
  machine.set({ auto: 0, valve: 0.03 });
  machine.seconds(40);
  expect(shown()).toBe('starved');
  machine.set({ auto: 1 });
  machine.seconds(90);
  expect(shown()).toBeUndefined();
  machine.set({ waterIn: 47, waterOut: 55, cold: -15, speed: 90 });
  machine.seconds(90);
  expect(shown()).toBe('hot');
  expect(machine.state().speed).toBeLessThan(85);
  machine.set({ speed: 0 });
  machine.seconds(15);
  expect(shown()).toBe('off');
  machine.seconds(240);
  expect(shown()).toBe('even');
  machine.set({ heats: 2, warm: 60, cold: 20, speed: 90 });
  machine.seconds(60);
  expect(shown()).toBe('limit');
  machine.set({});
  machine.seconds(90);
  expect(shown()).toBeUndefined();
}, 90_000);

const stood = (params: Readonly<Record<string, number>>) => {
  const all = changed(params),
    settled = settledCircuit(all),
    reading = readHeatPump(settled.pump, circuitInputs(all, settled.litres));
  return { reading, wrong: pumpMistake(reading, settled, all, undefined) };
};

test('the right filling is best, and more of it subcools more', () => {
  const [little, right, much] = [0.12, 0.36, 0.7].map((filling) => stood({ filling }));
  expect([little.wrong, right.wrong, much.wrong]).toEqual(['little', undefined, 'much']);
  expect(right.reading.efficiency).toBeGreaterThan(1.15 * little.reading.efficiency);
  expect(right.reading.efficiency).toBeGreaterThan(1.15 * much.reading.efficiency);
  expect(little.reading.subcooling).toBeLessThan(1);
  expect(right.reading.subcooling).toBeGreaterThan(4);
  expect(much.reading.subcooling).toBeGreaterThan(right.reading.subcooling + 10);
  expect(much.reading.condenser.pressure).toBeGreaterThan(right.reading.condenser.pressure + 3);
}, 30_000);

test('the valve holds the superheat that is asked for, which costs heat, and without any liquid gets through', () => {
  const [none, usual, more, most] = [0, 5, 10, 20].map((superheat) => stood({ superheat }));
  expect(none.wrong).toBe('liquid');
  expect(most.wrong).toBe('starved');
  expect(more.reading.superheat).toBeCloseTo(10, 0);
  expect(usual.reading.efficiency).toBeGreaterThan(more.reading.efficiency);
  expect(more.reading.efficiency).toBeGreaterThan(most.reading.efficiency);
}, 30_000);

test.each([
  ['floor', {}],
  ['radiator, up to the pressure limit', { heats: 1, waterIn: 47, waterOut: 55 }],
  ['turbo wheel, up to a stall', { compressor: 3 }],
])(
  'filled or emptied as it runs it comes back to the same: %s',
  (_, params) => {
    const machine = run();
    machine.set(params);
    machine.seconds(60);
    const { efficiency } = machine.state().reading;
    for (const filling of [0.12, 0.7]) {
      machine.set({ ...params, filling });
      machine.seconds(4);
      // It takes its time.
      expect(Math.abs(machine.state().propane - filling)).toBeGreaterThan(0.05);
      machine.seconds(60);
      expect(machine.state().propane).toBeCloseTo(filling, 4);
      expect(machine.state().mistake).toBeDefined();
      machine.set(params);
      machine.seconds(80);
      expect(machine.state().mistake).toBeUndefined();
      expect(machine.state().reading.efficiency).toBeCloseTo(efficiency, 1);
    }
  },
  60_000,
);

const view = scene.workspace.viewState.views[0],
  { choices, sliders } = heatPumpSceneCatalogue[0].play;
const after = (from: typeof scene.document, change: SceneControlChange) =>
  applyFieldEdits(from, 'operations' in change ? change.operations : []);
const slider = (from: typeof scene.document, label: string) =>
  resolveSlider(
    sliders.find((each) => each.label === label)!,
    from,
    view,
  );

test('what it heats brings its water, there and back, and one Undo takes that back', () => {
  const pick = (from: typeof scene.document, value: number) =>
      after(from, resolveChoice(choices[0], from, view)!.pick(String(value))),
    radiator = pick(scene.document, 1);
  expect(circuit(radiator.document).grid.params).toMatchObject({ heats: 1, waterIn: 47, waterOut: 55 });
  expect(circuit(pick(radiator.document, 0).document).grid.params).toMatchObject(water);
  expect(circuit(applyFieldEdits(radiator.document, radiator.inverse).document).grid.params).toEqual(
    opened.grid.params,
  );
  // The card has the room's air only where that is heated.
  expect(slider(radiator.document, 'Room air')).toBeUndefined();
  const air = pick(radiator.document, 2).document;
  expect(slider(air, 'Room air')).toBeDefined();
  expect(slider(air, 'Water in')).toBeUndefined();
});

test('water comes out warmer than it goes in, from whichever side it is set', () => {
  const params = (from: ReturnType<typeof after>) => circuit(from.document).grid.params;
  expect(params(after(scene.document, slider(scene.document, 'Water in')!.change(50)))).toMatchObject({
    waterIn: 50,
    waterOut: 51,
  });
  const cooler = after(scene.document, slider(scene.document, 'Water out')!.change(24));
  expect(params(cooler)).toMatchObject({ waterIn: 23, waterOut: 24 });
  expect(circuit(applyFieldEdits(cooler.document, cooler.inverse).document).grid.params).toEqual(
    opened.grid.params,
  );
});

test('asking for an outlet gives the pump back to itself after a hand was on it', () => {
  const byHand = applyFieldEdits(scene.document, [setsItself(opened.id, 'pump', false)]).document,
    outlet = slider(byHand, 'Water out')!;
  expect(outlet.itself).toBeDefined();
  expect(circuit(after(byHand, outlet.change(40)).document).grid.params).toMatchObject({
    pump: 1,
    waterOut: 40,
  });
});

test('the marked drop goes round through all four parts, and stops with the machine', () => {
  // The same numbers every time.
  let next = 1;
  vi.spyOn(Math, 'random').mockImplementation(() => (next = (next * 16807) % 2147483647) / 2147483647);
  const machine = run(),
    parts: string[] = [];
  // A round takes about half a minute, most of it as liquid in the warm coil.
  for (let k = 0; k < 100; k++) {
    machine.seconds(1);
    const { part } = machine.state().drop;
    if (parts.at(-1) !== part) {
      parts.push(part);
    }
  }
  const order = ['valve', 'evaporator', 'compressor', 'condenser'],
    first = order.indexOf(parts[0]);
  expect(parts.length).toBeGreaterThan(5);
  parts.forEach((part, k) => expect(part).toBe(order[(first + k) % 4]));
  machine.set({ speed: 0 });
  machine.seconds(120);
  const { x, y } = machine.state().drop;
  machine.seconds(2);
  expect(Math.hypot(machine.state().drop.x - x, machine.state().drop.y - y)).toBeLessThan(2);
  vi.restoreAllMocks();
}, 30_000);
