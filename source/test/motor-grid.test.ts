import { beforeAll, expect, it } from 'vite-plus/test';

import type { GridFieldObject } from '../model/field-document';
import { motorSlowdown } from '../model/motor';
import {
  createMachine,
  fieldGrid,
  fieldShares,
  readFields,
  turnMagnet,
  type MachineFields,
} from '../model/motor-field';
import file from '../model/motor-fields.bin?url&inline';
import { motorSceneParts } from '../model/motor-scene';
import { createMotorAdapter } from '../runtime/motor-grid';
import type { WebGpuContext } from '../runtime/webgpu-context';

let fields: MachineFields;
beforeAll(async () => {
  fields = readFields(await (await fetch(file)).arrayBuffer());
});

it('keeps the fields that the machine has now', () => {
  // After a change to the machine: node tooling/motor-fields.mjs.
  const sheet = createMachine(96),
    { nodes, cell } = fieldGrid,
    currents = [-35, 69, -34],
    shares = fieldShares(0.7, currents);
  turnMagnet(sheet, 0.7);
  sheet.solve(currents, 18, 10);
  const node = (x: number) => Math.round(x / cell + (nodes - 1) / 2),
    kept = (x: number, y: number) =>
      fields.reduce((sum, field, way) => sum + shares[way] * field[node(y) * nodes + node(x)], 0);
  // The flux through each tooth is what A gains from the slot on one side to that on the other: up to 0.53 here.
  for (const tooth of [0, 1, 2]) {
    const [before, after] = [-0.55, 0.55].map((aside) => {
      const angle = (2 * Math.PI * tooth) / 3 + aside,
        [x, y] = [0.54 * Math.cos(angle), 0.54 * Math.sin(angle)];
      return kept(x, y) - sheet.addedAt(x, y);
    });
    expect(Math.abs(after - before)).toBeLessThan(0.025);
  }
});

const world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
function open(params: Readonly<Record<string, number>> = {}) {
  const { grid } = motorSceneParts('motor-lamps'),
    node: GridFieldObject = { ...grid, grid: { ...grid.grid, params: { ...grid.grid.params, ...params } } };
  let published = new Float32Array();
  const gpu = {
      queue: {
        writeBuffer: (_to: unknown, _at: number, values: Float32Array<ArrayBuffer>) => (published = values),
      },
    },
    adapter = createMotorAdapter({ device: { gpu } } as unknown as WebGpuContext, node, fields),
    outputs = {} as GPUBuffer,
    hold = (angle: number, radius = 0.15, holds = true) =>
      adapter.poke(
        [{ x: 0.5 + radius * Math.cos(angle), y: 0.5 + radius * Math.sin(angle), amplitude: 0, holds }],
        world,
      );
  return {
    now: () => adapter.motor!,
    published: () => published,
    hold,
    wait(seconds: number, each: (seconds: number) => void = () => undefined) {
      for (let k = 1; k <= Math.round(60 * seconds); k++) {
        each(k / 60);
        adapter.advance(1 / 60, outputs, 0);
      }
    },
    /** Goes round from angle 0 at a steady speed, turns a second. */
    drag(turns: number, speed: number) {
      hold(0);
      this.wait(turns / speed, (t) => hold(2 * Math.PI * speed * t));
    },
  };
}

it('stays still until a hand turns it, and follows the hand the way it goes', () => {
  const machine = open(),
    start = machine.now().angle;
  machine.wait(1);
  expect(machine.now().angle).toBe(start);
  expect(machine.now().glow).toEqual([0, 0, 0]);
  // A quarter turn from the right to below, wherever the north side stands.
  machine.hold(0);
  machine.wait(1, (t) => machine.hold(((Math.PI / 2) * t) / 1));
  machine.wait(1);
  expect(Math.abs(machine.now().angle - start - Math.PI / 2)).toBeLessThan(0.1);
  // Over the middle, where a hair's breadth is half a turn, nothing jerks.
  const { angle } = machine.now();
  machine.hold(Math.PI / 2, 0.002);
  machine.hold(-Math.PI / 2, 0.002);
  machine.wait(0.5);
  expect(Math.abs(machine.now().angle - angle)).toBeLessThan(0.1);
  expect(Math.max(...machine.published())).toBeGreaterThan(1.2);
  expect(Math.max(...machine.published())).toBeLessThan(2.6);
});

it('lights the lamps on a slow first turn, and drags more with more of them', () => {
  let before = 0;
  for (const lamps of [1, 4]) {
    const machine = open({ lamps });
    let brightest = 0;
    machine.hold(0);
    // A turn in three seconds.
    machine.wait(6, (t) => {
      machine.hold((2 * Math.PI * t) / 3);
      brightest = Math.max(brightest, ...machine.now().glow);
    });
    // Seen well within its first turn.
    expect(brightest).toBeGreaterThan(0.35);
    const { hand, reading } = machine.now(),
      lag = hand!.now - hand!.took;
    // Degrees that the magnet stays behind.
    expect((lag * 180) / Math.PI).toBeGreaterThan(before + 3);
    before = 2 * ((lag * 180) / Math.PI);
    expect(Math.abs((reading.lamps + reading.lost) / reading.hand - 1)).toBeLessThan(0.1);
    expect(Math.abs(reading.rpm / ((60 * motorSlowdown) / 3) - 1)).toBeLessThan(0.05);
  }
});

it('keeps all twelve houses lit for a steady hand, and not for a slow one', () => {
  for (const [turns, least, most] of [
    [0.2, 0, 0.15],
    [0.6, 0.5, 1],
    [1, 0.7, 1],
  ]) {
    const machine = open({ lamps: 4 });
    let darkest = 1;
    machine.hold(0);
    machine.wait(13, (t) => {
      machine.hold(2 * Math.PI * turns * t);
      darkest = t > 3 ? Math.min(darkest, ...machine.now().glow) : 1;
    });
    expect(darkest).toBeGreaterThan(least);
    expect(darkest).toBeLessThan(most);
  }
});

it('slips in a hand that hurries, and never holds more than the picture is good for', () => {
  const machine = open({ lamps: 4 });
  machine.hold(0);
  let most = 0;
  machine.wait(3, (t) => {
    machine.hold(2 * Math.PI * 3 * t);
    most = Math.max(most, ...machine.now().currents.map(Math.abs));
  });
  const { hand } = machine.now();
  expect(hand!.now - hand!.took).toBeLessThan(1.7);
  expect(most).toBeLessThan(230);
  // Let go, it comes to rest and the lamps go out.
  machine.hold(0, 0.15, false);
  machine.wait(12);
  expect(Math.max(...machine.now().glow)).toBeLessThan(0.001);
});

it('runs on the battery, and a hand that stops it draws more current', () => {
  const machine = open({ battery: 1, volts: 6 });
  machine.wait(3);
  expect(machine.now().reading.rpm / 60 / motorSlowdown).toBeGreaterThan(0.65);
  const free = Math.max(...machine.now().currents.map(Math.abs));
  machine.hold(0);
  machine.wait(4, () => machine.hold(0));
  const { angle } = machine.now();
  machine.wait(4, () => machine.hold(0));
  expect(machine.now().angle).toBeCloseTo(angle, 1);
  expect(Math.max(...machine.now().currents.map(Math.abs))).toBeGreaterThan(3 * free);
});
