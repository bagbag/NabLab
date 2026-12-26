import { expect, test } from 'vite-plus/test';

import { sceneGrids, type GridFieldObject } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { heatPumpMachine, readHeatPump, restingHeatPump, stepHeatPump } from '../model/heat-pump';
import { heatPumpSceneCatalogue, mistakeTexts, pumpBalance, pumpPlates } from '../model/heat-pump-scene';
import { resolveSlider, resolveSwitch } from '../model/scene-controls';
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

test('the plates, the balance and the picture show what the model calculates', () => {
  const inputs = {
      outdoor: { temperature: 5, flow: 1, medium: 'air' },
      indoor: { temperature: 22, flow: 1, medium: 'air' },
      heating: true,
      speed: 60,
    } as const,
    pump = restingHeatPump(5, 22);
  stepHeatPump(pump, inputs, 220);
  const own = readHeatPump(pump, inputs),
    last = heatPumpMachine.cells - 1,
    machine = run();
  machine.seconds(5);
  const plates = pumpPlates(machine.state());
  expect(plates).toHaveLength(5);
  for (const [k, is, boils, bar] of [
    [0, own.evaporator.cells[last].temperature, own.evaporator.boiling, own.evaporator.pressure],
    [1, own.evaporator.cells[0].temperature, own.evaporator.boiling, own.evaporator.pressure],
    [2, own.discharge.temperature, own.condenser.boiling, own.condenser.pressure],
    [4, own.condenser.cells[last].temperature, own.condenser.boiling, own.condenser.pressure],
  ] as const) {
    expect(plates[k].is).toBeCloseTo(is, 0);
    expect(plates[k].boils).toBeCloseTo(boils, 0);
    expect(plates[k].what).toContain(`${bar.toFixed(1)} bar`);
  }
  const { into, drive, out } = pumpBalance(machine.state().reading);
  expect(into).toBeCloseTo(own.heatIn, 0);
  expect(out).toBeCloseTo(into + drive, 6);
  // The Probe reads the propane in the coils and the air beside them.
  const { nodes } = machine.adapter,
    at = (x: number, y: number) =>
      machine.written()[Math.floor((y / 1000) * nodes[1]) * nodes[0] + Math.floor((x / 1600) * nodes[0])];
  expect(at(300, 765)).toBeCloseTo(own.evaporator.boiling, 0);
  expect(at(800, 60)).toBe(22);
  expect(at(800, 950)).toBe(5);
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
  machine.set({ speed: 0 });
  machine.seconds(8);
  expect(shown()).toBe('off');
  machine.seconds(80);
  expect(shown()).toBe('even');
  machine.set({ warm: 60, cold: 20, speed: 90 });
  machine.seconds(60);
  expect(shown()).toBe('limit');
}, 30_000);

test('a hand on the valve on the card ends that it sets itself, and one Undo gives that back', () => {
  const view = scene.workspace.viewState.views[0],
    [, valve] = heatPumpSceneCatalogue[0].play.sliders,
    [itself] = heatPumpSceneCatalogue[0].play.switches,
    change = resolveSlider(valve, scene.document, view)!.change(0.6);
  expect(resolveSwitch(itself, scene.document, view)!.on).toBe(true);
  const edited = applyFieldEdits(scene.document, 'operations' in change ? change.operations : []);
  expect(circuit(edited.document).grid.params).toMatchObject({ valve: 0.6, auto: 0 });
  expect(resolveSwitch(itself, edited.document, view)!.on).toBe(false);
  const undone = applyFieldEdits(edited.document, edited.inverse).document;
  expect(circuit(undone).grid.params).toEqual(opened.grid.params);
});

test('the marked drop goes round through all four parts, and stops with the machine', () => {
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
});
