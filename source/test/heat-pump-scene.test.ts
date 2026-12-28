import { expect, onTestFinished, test } from 'vite-plus/test';

import { sceneGrids, type GridFieldObject } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { propaneIn, readHeatPump } from '../model/heat-pump';
import {
  circuitInputs,
  coilCurve,
  cutaway,
  degrees,
  heatPumpSceneCatalogue,
  heatTank,
  litre,
  mistakeTexts,
  pumpBalance,
  pumpMistake,
  pumpPlates,
  pumpTurn,
  runCircuit,
  settledCircuit,
  type CurvePoint,
  type PumpState,
} from '../model/heat-pump-scene';
import {
  resolveChoice,
  resolveSlider,
  isSet,
  resolveSwitch,
  setsItself,
  type SceneControlChange,
} from '../model/scene-controls';
import { createHeatPumpAdapter } from '../runtime/heat-pump-grid';
import type { WebGpuContext } from '../runtime/webgpu-context';
import { noPool, stirredTank, straightGas } from './straight-gas';

const scene = createFieldScene('fridge-cycle'),
  circuit = (from: typeof scene.document): GridFieldObject =>
    sceneGrids(from).find(({ node }) => node.grid.solver === 'heat-pump')!.node,
  opened = circuit(scene.document);
type Params = Readonly<Record<string, number>>;
const changed = (params: Params) => ({ ...opened.grid.params, ...params });
// Of the GPU the adapter only takes a place to write its temperatures to.
async function run(params: Params = {}) {
  let written = new Float32Array();
  const gpu = {
      queue: {
        writeBuffer: (_: unknown, __: number, values: Float32Array<ArrayBuffer>) => (written = values),
      },
    },
    tank = stirredTank(),
    adapter = await createHeatPumpAdapter(
      { device: { gpu } } as unknown as WebGpuContext,
      { ...opened, grid: { ...opened.grid, params: changed(params) } },
      { gas: straightGas(), pool: noPool(), tank },
    );
  return {
    adapter,
    tank,
    state: () => adapter.heatPump!.state,
    written: () => written,
    set: (params: Params) => adapter.update({ ...opened, grid: { ...opened.grid, params: changed(params) } }),
    seconds: (count: number, steps = 20) => {
      for (let k = 0; k < steps * count; k++) {
        adapter.advance(1 / steps, {} as GPUBuffer, 0);
      }
    },
  };
}

const shown = new Map<string, Promise<PumpState>>();
/** What the scene shows as it opens with these settings, worked out once. */
function opens(params: Params = {}) {
  const key = JSON.stringify(params);
  if (!shown.has(key)) {
    shown.set(
      key,
      run(params).then(({ state }) => state()),
    );
  }
  return shown.get(key)!;
}

const settled = new Map<string, ReturnType<typeof settledCircuit>>();
/** Minutes with the same settings are worked out once. */
function standing(params: ReturnType<typeof changed>) {
  const key = JSON.stringify(params);
  if (!settled.has(key)) {
    settled.set(key, settledCircuit(params));
  }
  return structuredClone(settled.get(key)!);
}
/** The machine after minutes with these settings, without its picture, which takes most of the time. */
function bench(params: Params = {}) {
  let all = changed(params),
    wrong: ReturnType<typeof pumpMistake>;
  const circuit = standing(all),
    reading = () => readHeatPump(circuit.pump, circuitInputs(all, circuit.litres));
  const look = () => (wrong = pumpMistake(reading(), circuit, all, wrong));
  look();
  const seconds = (count: number) => {
    for (let k = 0; k < 2 * count; k++) {
      runCircuit(circuit, all, 0.5);
      look();
    }
  };
  return {
    circuit,
    reading,
    wrong: () => wrong,
    propane: () => propaneIn(circuit.pump),
    set: (next: Params) => void (all = changed(next)),
    seconds,
    /** Goes on until it says this, for so many seconds at most. */
    until: (what: typeof wrong, most: number) => {
      for (let k = 0; k < most && wrong !== what; k++) {
        seconds(1);
      }
      expect(wrong).toBe(what);
    },
  };
}

/** The machine that stood there running, a minute after it got these settings: sooner worked out than minutes from its start. */
function turnedTo(params: Params) {
  const machine = bench();
  machine.set(params);
  machine.seconds(60);
  return machine;
}

const water = { indoors: 0, waterIn: 30, waterOut: 35 };
const summer = { season: 1, cools: 1, outside: 32, waterIn: 23, waterOut: 18, room: 26 };
const plate = (state: PumpState, what: string) =>
  pumpPlates(state).find((each) => each.what === what || each.value.startsWith(what))!.value;

test('it opens as it runs, and what it takes in and what drives it is what it gives off', async () => {
  const { state, adapter, written } = await run(),
    balance = pumpBalance(state().reading);
  expect(balance.settled).toBe(true);
  expect(balance.out).toBeCloseTo(balance.into + balance.drive, 6);
  // With what the four-way valve's ports cost: 4.5 without.
  expect(balance.efficiency).toBeCloseTo(4.45, 1);
  expect(plate(state(), 'water out')).toBe(degrees(35));
  expect(state().litres).toBeGreaterThan(12);
  expect(state().litres).toBeLessThan(17);
  // The Probe reads the propane in the coils, and the water or the air beside them.
  adapter.advance(1 / 20, {} as GPUBuffer, 0);
  const { nodes } = adapter,
    { width, height, upper, lower, coil, water, fourWay } = cutaway,
    at = (x: number, y: number) =>
      written()[Math.floor((y / height) * nodes[1]) * nodes[0] + Math.floor((x / width) * nodes[0])];
  expect(at(coil.left + 100, lower)).toBeCloseTo(state().reading.evaporator.boiling, 0);
  expect(at(150, water.y)).toBe(30);
  expect(at(water.out - 5, water.y)).toBeCloseTo(35, 0);
  const beside = at(800, upper - 65);
  expect(beside).toBeGreaterThan(31);
  expect(beside).toBeLessThan(34);
  expect(at(800, 960)).toBe(7);
  // On both sides of the four-way valve: the squeezed gas, and what goes back to the compressor.
  expect(at(fourWay.lower, 340)).toBeCloseTo(state().reading.discharge.temperature, 0);
  expect(at(fourWay.back, 450)).toBeCloseTo(state().reading.evaporator.pipes.compressor.temperature, 0);
});

test('the pump finds the flow for the water that is asked for, or says that it cannot', () => {
  const [floor, radiator] = [water, { indoors: 1, waterIn: 47, waterOut: 55 }].map(turnedTo);
  expect(floor.reading().leaving.indoor).toBeCloseTo(35, 0);
  expect(radiator.reading().leaving.indoor).toBeCloseTo(55, 0);
  expect(radiator.reading().efficiency).toBeLessThan(0.75 * floor.reading().efficiency);
  // From one end of what it can do to the other.
  expect(turnedTo({ waterIn: 20, waterOut: 60 }).wrong()).toBe('slowest');
  expect(turnedTo({ waterIn: 30, waterOut: 31 }).wrong()).toBe('fastest');
  const [little, much] = [5, 30].map((flow) => turnedTo({ pump: 0, flow }));
  expect(little.reading().leaving.indoor).toBeGreaterThan(much.reading().leaving.indoor + 8);
  expect(little.wrong()).toBeUndefined();
});

test('a tank’s water warms by the machine’s heat, less what the tap takes, and makes its work harder', async () => {
  const machine = await run({ indoors: 3 }),
    first = pumpBalance(machine.state().reading).lasting;
  let heat = 0;
  const runs = (seconds: number) => {
    for (let k = 0; k < seconds; k++) {
      machine.adapter.advance(1, {} as GPUBuffer, 0);
      heat += machine.state().reading.heatOut * heatTank.faster;
    }
  };
  runs(50);
  const { inside, reading } = machine.state();
  expect(inside).toBeGreaterThan(heatTank.start + 8);
  expect(pumpBalance(reading).lasting).toBeLessThan(0.8 * first);
  machine.set({ indoors: 3, tap: 1 });
  runs(20);
  const { drawn, taken } = machine.tank.news(),
    held = (drawn - heatTank.start) * 60 * litre * heatTank.litres;
  expect(taken).toBeGreaterThan(1000);
  expect(Math.abs((held + taken) / heat - 1)).toBeLessThan(0.02);
  // Back from the floor it is filled anew.
  machine.set({});
  machine.set({ indoors: 3 });
  expect(machine.tank.news().drawn).toBe(heatTank.start);
});

test('while it changes it says what it keeps, and its efficiency waits', () => {
  const machine = bench();
  machine.set({ indoors: 1, waterIn: 47, waterOut: 55 });
  machine.seconds(4);
  const soon = pumpBalance(machine.reading());
  expect(soon.settled).toBe(false);
  expect(soon.keeps).toBeGreaterThan(1);
  machine.seconds(50);
  expect(pumpBalance(machine.reading()).settled).toBe(true);
});

test.each([
  ['upper', 'heats', 0],
  ['lower', 'heats', 0],
  ['upper', 'heats', 2],
  ['upper', 'cools', 0],
  ['lower', 'cools', 0],
  ['upper', 'cools', 2],
] as const)(
  'the propane is never on the wrong side of what passes it: %s coil, %s, indoors %i',
  async (which, way, indoors) => {
    const state = await opens({ ...(way === 'cools' ? summer : {}), indoors });
    const { propane, passing, wet, dry } = coilCurve(state, which === 'upper'),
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
      expect((which === 'upper') === (way === 'heats') ? over : -over).toBeGreaterThan(0);
    }
    expect(wet).toBeLessThan(dry);
  },
);

test('each way to run it wrong brings its label, and setting it right takes the label away', () => {
  const machine = bench();
  machine.seconds(1);
  expect(machine.wrong()).toBeUndefined();
  machine.set({ auto: 0, valve: 1 });
  machine.until('caught', 15);
  // With so much propane the separator gets full.
  machine.set({ auto: 0, valve: 1, filling: 0.7 });
  machine.until('locked', 60);
  expect(machine.circuit.pump.speed).toBe(0);
  expect(mistakeTexts.locked[0]).toBe('compressor');
  machine.set({ auto: 0, valve: 0.03 });
  machine.until('starved', 40);
  machine.set({ auto: 1 });
  machine.until(undefined, 90);
  machine.set({ waterIn: 47, waterOut: 55, outside: -15, speed: 90 });
  machine.until('hot', 180);
  machine.seconds(5);
  expect(machine.circuit.pump.speed).toBeLessThan(85);
  machine.set({ speed: 0 });
  machine.until('off', 15);
  machine.until('even', 240);
  machine.set({ indoors: 2, room: 60, outside: 20, speed: 90 });
  // What the separator caught at the start is missing in the coils at first.
  machine.until('limit', 120);
  machine.set({});
  machine.until(undefined, 90);
});

test('the right filling is best, and more of it subcools more', () => {
  const [little, right, much] = [0.12, 0.36, 0.7].map((filling) => turnedTo({ filling }));
  expect([little, right, much].map(({ wrong }) => wrong())).toEqual(['little', undefined, 'much']);
  expect(right.reading().efficiency).toBeGreaterThan(1.15 * little.reading().efficiency);
  expect(right.reading().efficiency).toBeGreaterThan(1.15 * much.reading().efficiency);
  expect(little.reading().subcooling).toBeLessThan(1);
  expect(right.reading().subcooling).toBeGreaterThan(4);
  expect(much.reading().subcooling).toBeGreaterThan(right.reading().subcooling + 10);
  expect(much.reading().condenser.pressure).toBeGreaterThan(right.reading().condenser.pressure + 3);
});

test('the valve holds the superheat that is asked for, which costs heat, and without any liquid comes along', () => {
  const [none, usual, more, most] = [0, 5, 10, 20].map((superheat) => turnedTo({ superheat }));
  expect(none.wrong()).toBe('caught');
  expect(most.wrong()).toBe('starved');
  expect(more.reading().superheat).toBeCloseTo(10, 0);
  expect(usual.reading().efficiency).toBeGreaterThan(more.reading().efficiency);
  expect(more.reading().efficiency).toBeGreaterThan(most.reading().efficiency);
});

test.each([
  ['floor', {}],
  ['radiator, up to the pressure limit', { indoors: 1, waterIn: 47, waterOut: 55 }],
  ['turbo wheel, up to a stall', { compressor: 3 }],
])('filled or emptied as it runs it comes back to the same: %s', (_, params) => {
  const machine = bench(params);
  const { efficiency } = machine.reading();
  for (const filling of [0.12, 0.7]) {
    machine.set({ ...params, filling });
    machine.seconds(4);
    // It takes its time.
    expect(Math.abs(machine.propane() - filling)).toBeGreaterThan(0.05);
    machine.seconds(25);
    expect(machine.propane()).toBeCloseTo(filling, 4);
    expect(machine.wrong()).toBeDefined();
    machine.set(params);
    machine.seconds(80);
    expect(machine.wrong()).toBeUndefined();
    expect(machine.reading().efficiency).toBeCloseTo(efficiency, 1);
  }
});

const view = scene.workspace.viewState.views[0],
  {
    choices: [machines, , ...choices],
    sliders,
  } = heatPumpSceneCatalogue[0].play;
const after = (from: typeof scene.document, change: SceneControlChange) =>
  applyFieldEdits(from, 'operations' in change ? change.operations : []);
const slider = (from: typeof scene.document, label: string) =>
  resolveSlider(
    // As the card: of the two ways to run it, each has its own.
    sliders.find(
      (each) =>
        each.label === label &&
        [each.when].flat().every((when) => when.value === circuit(from).grid.params.season),
    )!,
    from,
    view,
  );

test('what it heats brings its water, there and back, and one Undo takes that back', () => {
  const pick = (from: typeof scene.document, value: number) =>
      after(from, resolveChoice(choices[1], from, view)!.pick(String(value))),
    radiator = pick(scene.document, 1);
  expect(circuit(radiator.document).grid.params).toMatchObject({ indoors: 1, waterIn: 47, waterOut: 55 });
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

test('the tank has its tap on the card, and its water no settings; cooling goes on with a floor', () => {
  const [tap] = heatPumpSceneCatalogue[0].play.switches,
    pick = (from: typeof scene.document, which: number, value: number) =>
      after(from, resolveChoice(choices[which], from, view)!.pick(String(value))).document,
    params = (from: typeof scene.document) => circuit(from).grid.params,
    tank = pick(scene.document, 1, 3);
  expect(tap.when).toMatchObject({ value: params(tank).indoors });
  expect(slider(tank, 'Water in')).toBeUndefined();
  expect(slider(tank, 'Water out')).toBeUndefined();
  expect(slider(tank, 'Room air')).toBeUndefined();
  const open = after(tank, resolveSwitch(tap, tank, view)!.change(true)).document;
  expect(params(open).tap).toBe(1);
  expect(params(pick(open, 0, 1))).toMatchObject({ ...summer, indoors: 0 });
  // Another tank starts with its tap closed.
  expect(params(pick(pick(open, 1, 0), 1, 3)).tap).toBe(0);
});

test('injection waits where the compressor or the way round has no use for it, and tells what it brings', async () => {
  const [, injection] = heatPumpSceneCatalogue[0].play.switches;
  const waits = (params: Params) =>
    !!resolveSwitch(
      injection,
      applyFieldEdits(
        scene.document,
        Object.entries(params).map(([parameter, value]) => ({
          kind: 'patch-grid-parameter' as const,
          target: opened.id,
          parameter,
          value,
        })),
      ).document,
      view,
    )!.waits;
  expect([0, 1, 2, 3].map((compressor) => waits({ compressor }))).toEqual([false, true, false, true]);
  expect(waits({ cools: 1 })).toBe(true);

  const machine = await run({ outside: -15 }),
    before = machine.state().reading.heatOut;
  expect(machine.state().without).toBeUndefined();
  expect(machine.state().reading.injection).toBeUndefined();
  machine.set({ outside: -15, injection: 1 });
  machine.seconds(12, 4);
  // It shows within seconds, against the same machine that goes on without.
  const { without, reading } = machine.state();
  expect(without!.heatOut).toBeCloseTo(before, 1);
  expect(reading.heatOut / without!.heatOut).toBeGreaterThan(1.15);
  expect(pumpPlates(machine.state()).some(({ part }) => part === 'injection')).toBe(true);
  // On at a compressor that has no port for it, it is off. A piston squeezes so hard in the cold that its gas fills all there is.
  machine.set({ outside: -15, injection: 1, compressor: 1 });
  machine.seconds(2);
  expect(machine.state().without).toBeUndefined();
  expect(machine.state().reading.injection).toBeUndefined();
});

test('the simple machine runs without what it leaves out, and the full one gets its compressor and propane back', async () => {
  const before = { compressor: 2, filling: 0.7, outside: 0, speed: 50, season: 1, cools: 1, injection: 1 },
    from = applyFieldEdits(
      scene.document,
      Object.entries(before).map(([parameter, value]) => ({
        kind: 'patch-grid-parameter' as const,
        target: opened.id,
        parameter,
        value,
      })),
    ).document,
    simple = after(from, resolveChoice(machines, from, view)!.pick('1')).document,
    params = circuit(simple).grid.params;
  expect(params).toMatchObject({ ...before, simple: 1, season: 0, cools: 0, ...water });
  const [, injection] = heatPumpSceneCatalogue[0].play.switches;
  expect(isSet(injection.when, simple, view)).toBe(false);

  // In the weather that the full machine stands in here.
  const machine = await run({ ...params, outside: 7, speed: 60 }),
    { state } = machine;
  machine.seconds(5, 4);
  const { heatIn, power, heatOut, straight, locked, compressor, superheat } = state().reading;
  expect(straight).toBe(true);
  expect(locked).toBe(false);
  expect(compressor).toBe('rolling');
  expect(state().without).toBeUndefined();
  expect(state().propane).toBeCloseTo(0.36, 4);
  expect((heatIn + power) / heatOut).toBeCloseTo(1, 2);
  expect(superheat).toBeCloseTo(5, 0);
  expect(pumpPlates(state()).some(({ part }) => part === 'separator' || part === 'pump')).toBe(false);
  // The same work as the full machine's with the same settings.
  const full = bench();
  expect(heatOut / full.reading().heatOut).toBeCloseTo(1, 1);
  machine.set({ ...params, simple: 0, injection: 0 });
  machine.seconds(1, 4);
  expect(state().reading).toMatchObject({ straight: false, compressor: 'scroll' });
  expect(state().propane).toBeCloseTo(0.7, 2);
});

test('liquid gets into the simple machine’s compressor and does not stop it, which is told', () => {
  const machine = bench({ simple: 1 });
  machine.set({ simple: 1, auto: 0, valve: 1 });
  machine.seconds(20);
  expect(machine.reading().liquidDrawn).toBeGreaterThan(0.1);
  expect(machine.reading().locked).toBe(false);
  expect(machine.wrong()).toBe('unguarded');
});

test('the switch to cooling brings the summer, and back the winter, whatever it had to heat', () => {
  const pick = (from: typeof scene.document, which: number, value: number) =>
      after(from, resolveChoice(choices[which], from, view)!.pick(String(value))).document,
    params = (from: typeof scene.document) => circuit(from).grid.params;
  // The water of the other way is set also from where only air is heated.
  const cools = pick(pick(scene.document, 1, 2), 0, 1);
  expect(params(cools)).toMatchObject({ ...summer, indoors: 0 });
  const coil = pick(cools, 2, 1);
  expect(params(coil)).toMatchObject({ indoors: 1, waterIn: 12, waterOut: 7 });
  expect(params(pick(coil, 0, 0))).toEqual(opened.grid.params);
  // Here the water comes out colder than it goes in.
  expect(params(after(cools, slider(cools, 'Water in')!.change(12)).document)).toMatchObject({
    waterIn: 12,
    waterOut: 11,
  });
});

test('switched to cooling it says what happens, and then takes the heat out of the water', () => {
  let all = changed({});
  const circuit = standing(all),
    reading = () => readHeatPump(circuit.pump, circuitInputs(all, circuit.litres)),
    told: (string | undefined)[] = [];
  let turn: ReturnType<typeof pumpTurn>;
  const seconds = (count: number) => {
    for (let k = 0; k < 10 * count; k++) {
      runCircuit(circuit, all, 0.1);
      turn = pumpTurn(reading(), all, turn);
      if (!k || turn !== told.at(-1)) {
        told.push(turn);
      }
    }
  };
  all = changed(summer);
  seconds(60);
  expect(told).toEqual(['rushes', 'evens', 'builds', undefined]);
  const { heating, leaving } = reading(),
    balance = pumpBalance(reading());
  expect(heating).toBe(false);
  expect(leaving.indoor).toBeCloseTo(18, 0);
  expect(leaving.outdoor).toBeGreaterThan(33);
  expect(balance.settled).toBe(true);
  expect(balance.efficiency).toBeCloseTo(balance.into / balance.drive, 0);
  expect(balance.efficiency).toBeLessThan(balance.best(32)!);
  // Switched off, there is nothing to push the slider until the compressor runs again.
  all = changed({ ...summer, speed: 0 });
  seconds(110);
  all = changed({ speed: 0 });
  told.length = 0;
  seconds(20);
  expect(told).toEqual(['waits']);
  expect(reading().slider).toBe(1);
  all = changed({});
  told.length = 0;
  seconds(40);
  // The house is the warmer side already, and so has the higher pressure.
  expect(told).toEqual(['waits', 'rushes', undefined]);
  expect(reading().heating).toBe(true);
});

test.each([
  [
    'at its slowest, with little to climb',
    0,
    { ...summer, outside: 20, waterIn: 30, waterOut: 25, speed: 20 },
  ],
  // What its coils still hold pushes the slider.
  ['just after it was switched off', 5, { ...summer, speed: 0 }],
])('it does not go on saying that it was switched: %s', (_, off, next) => {
  const all = changed(next),
    circuit = standing(changed({})),
    reading = () => readHeatPump(circuit.pump, circuitInputs(all, circuit.litres));
  let turn: ReturnType<typeof pumpTurn>,
    turned = false;
  for (let k = 0; k < 10 * off; k++) {
    runCircuit(circuit, changed({ speed: 0 }), 0.1);
  }
  for (let k = 0; k < 600; k++) {
    runCircuit(circuit, all, 0.1);
    turn = pumpTurn(reading(), all, turn);
    turned ||= turn === 'rushes';
  }
  expect(turned).toBe(true);
  expect(turn).toBeUndefined();
  expect(reading().heating).toBe(false);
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

test('the marked drop goes round through all four parts, and stops with the machine', async () => {
  // The same numbers every time. A spy would keep each of the millions of calls.
  const { random } = Math;
  let next = 1;
  Math.random = () => (next = (next * 16807) % 2147483647) / 2147483647;
  onTestFinished(() => void (Math.random = random));
  // A fast compressor brings it round sooner.
  const machine = await run({ speed: 90 }),
    parts: string[] = [];
  // A round takes less than half a minute, most of it as liquid in the warm coil; once round and on is enough.
  for (let k = 0; k < 60 && parts.length < 5; k++) {
    // In longer steps than a screen's, as everyone runs this.
    machine.seconds(1, 10);
    const { part } = machine.state().drop;
    if (parts.at(-1) !== part) {
      parts.push(part);
    }
  }
  const order = ['valve', 'evaporator', 'compressor', 'condenser'],
    first = order.indexOf(parts[0]);
  expect(parts.length).toBe(5);
  parts.forEach((part, k) => expect(part).toBe(order[(first + k) % 4]));
  machine.set({ speed: 0 });
  for (let k = 0; k < 18 && machine.state().mistake !== 'even'; k++) {
    // In one step: it only has to run out.
    machine.seconds(5, 0.2);
  }
  expect(machine.state().mistake).toBe('even');
  // The picture is behind after such steps, and the last bit of the pressures still evens out.
  machine.seconds(10, 5);
  const { x, y } = machine.state().drop;
  machine.seconds(2);
  // Running, it goes hundreds of pixels in that time; in a coil the last of the gas still creeps.
  expect(Math.hypot(machine.state().drop.x - x, machine.state().drop.y - y)).toBeLessThan(6);
});
