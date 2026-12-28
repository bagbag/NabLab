import { expect, it } from 'vite-plus/test';

import type { GridFieldObject } from '../model/field-document';
import {
  energyOf,
  meshCells,
  places,
  room,
  runStirling,
  stirling,
  stirlingAtRest,
  type StirlingSettings,
} from '../model/stirling';
import { stirlingSceneParts, stirlingView } from '../model/stirling-scene';
import { createStirlingAdapter, crankMiddle } from '../runtime/stirling-grid';
import type { WebGpuContext } from '../runtime/webgpu-context';

const settings = (over: Partial<StirlingSettings> = {}): StirlingSettings => ({
    under: 'nothing',
    brake: 0,
    swing: 0.01,
    mesh: true,
    ...over,
  }),
  turnedAt = (wanted: number) => (_: number, speed: number) =>
    Math.max(-6, Math.min(6, 3 * (wanted - speed)));

/** An engine in the flame that has run until its walls hardly change, and what its books gain a second. */
const steady = (over: Partial<StirlingSettings> = {}) => {
  const state = stirlingAtRest(over.swing ?? 0.014),
    on = settings({ under: 'flame', swing: 0.014, brake: 0.01, ...over });
  runStirling(state, on, 3);
  const { speed } = state;
  state.speed = 20;
  runStirling(state, on, 12);
  const from = { ...state.books },
    { angle } = state;
  let seconds = 0;
  while (state.angle - angle < 12 * Math.PI && seconds < 3) {
    runStirling(state, on, 1e-3);
    seconds += 1e-3;
  }
  const watts = (key: keyof typeof from) => (state.books[key] - from[key]) / seconds;
  return { state, speed, watts };
};
const run = steady();

it('stays at rest in the flame until it is pushed, and then runs and brakes', () => {
  expect(run.speed).toBe(0);
  // Left anywhere else it rolls out and stops, also from close to its inner dead centre and without the brake.
  for (const angle of [195, 210, 240, 270].map((degrees) => (degrees * Math.PI) / 180)) {
    const left = stirlingAtRest(0.01);
    runStirling(left, settings({ hand: (at, speed) => 20 * (angle - at) - speed }), 1.5);
    runStirling(left, settings({ under: 'flame' }), 8);
    expect(left.speed).toBe(0);
    expect(left.angle - angle).toBeLessThan(2 * Math.PI);
  }
  expect(run.state.speed * 9.55).toBeGreaterThan(300);
  expect(run.watts('brake')).toBeGreaterThan(8);
});

it('keeps its energy, turns heat into work, and stays well below Carnot', () => {
  const { state, watts } = run,
    { outside, brake, rubbed, hand } = state.books,
    gained = energyOf(state) - energyOf(stirlingAtRest(0.014));
  expect(Math.abs(gained - (outside + hand - brake - rubbed)) / outside).toBeLessThan(0.01);
  // Left out here: what the mesh holds against the air comes back as heat, and air that leaks out carries some.
  expect(Math.abs(watts('hot') + watts('cold') - watts('gas')) / watts('hot')).toBeLessThan(0.1);
  const share = watts('gas') / watts('hot'),
    best = 1 - state.cold / state.hot;
  expect(share).toBeGreaterThan(0.15);
  expect(share).toBeLessThan(0.6 * best);
});

it('gives about what engines that were built give, for its size, pressure and warmth', () => {
  // Watts by pressure, turns a second and swept volume, and by how far apart hot and cold are.
  const share = (watts: number, turns: number, volume: number, hot: number, cold: number) =>
      (watts / (room.pascal * turns * volume)) * ((hot + cold) / (hot - cold)),
    { state, watts } = run,
    swept = (Math.PI * stirling.bore ** 2 * 2 * 0.014) / 4,
    own = share(watts('brake'), state.speed / (2 * Math.PI), swept, state.hot, state.cold);
  // Çınar, Aksoy and Okur 2013: 43.18 W at 408 a minute, 450 °C; 86 mm bore, stroke at least twice its 24.75 mm crank.
  const better = share(43.18, 6.8, (Math.PI * 0.086 ** 2 * 0.0495) / 4, 723, 298),
    // Çınar and others 2005: 5.98 W at 208 a minute, 1000 °C, 192 cm³.
    worse = share(5.98, 208 / 60, 192e-6, 1273, 303);
  expect(own).toBeLessThan(1.6 * better);
  expect(own).toBeGreaterThan(worse);
});

it('gives less without its mesh', () => {
  expect(steady({ mesh: false }).watts('brake')).toBeLessThan(0.6 * run.watts('brake'));
});

it("has Schmidt's pressure when it is turned so slowly that the air is as warm as its walls", () => {
  const state = stirlingAtRest(0.02),
    on = settings({ swing: 0.02, under: 'flame', hand: turnedAt(0.3) }),
    area = (Math.PI * stirling.bore ** 2) / 4;
  runStirling(state, on, 4);
  let worst = 0;
  for (let k = 0; k < 40; k++) {
    runStirling(state, on, 0.5);
    const at = places(state.angle, state.swing),
      gap = Math.PI * stirling.bore * stirling.gap * stirling.displacer * stirling.open,
      air = state.mass.reduce((sum, mass) => sum + mass, 0),
      coldSpace = area * (at.piston - at.displacer - stirling.displacer),
      { hot, cold } = state,
      schmidt =
        (air * 287) /
        ((area * at.displacer + gap / 4) / hot +
          state.mesh.reduce((sum, kelvin) => sum + gap / 2 / meshCells / kelvin, 0) +
          (coldSpace + gap / 4) / cold);
    worst = Math.max(worst, Math.abs(state.pressure / schmidt - 1));
  }
  expect(worst).toBeLessThan(0.03);
});

it('runs the other way round on ice, and only so', () => {
  const after = (push: number) => {
    const state = stirlingAtRest(0.01),
      on = settings({ under: 'ice' });
    runStirling(state, on, 2);
    state.speed = push;
    runStirling(state, on, 25);
    return state.speed;
  };
  expect(after(-14)).toBeLessThan(-3);
  expect(Math.abs(after(14))).toBeLessThan(1);
});

it('carries heat when the hand turns it: away from the left end, or the other way round to it', () => {
  // The stroke that the scene opens with.
  const start = stirlingSceneParts('stirling-engine').grid.grid.params.stroke / 2000;
  const after = (speed: number) => {
    const state = stirlingAtRest(start);
    runStirling(state, settings({ swing: start, hand: turnedAt(speed) }), 4);
    return state;
  };
  const cooled = after(25);
  expect(cooled.hot).toBeLessThan(273);
  expect(cooled.cold).toBeGreaterThan(room.kelvin);
  expect(after(-25).hot).toBeGreaterThan(320);
});

it('is taken by the hand on its wheel, runs on when let go, and reads its turns', () => {
  const { grid } = stirlingSceneParts('stirling-engine'),
    node: GridFieldObject = grid,
    gpu = { queue: { writeBuffer: () => undefined } },
    adapter = createStirlingAdapter({ device: { gpu } } as unknown as WebGpuContext, node),
    world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    hold = (angle: number, holds = true) =>
      adapter.poke(
        [
          {
            x: 0.5 + (crankMiddle.x + 90 * Math.cos(angle) - stirlingView.x) / stirlingView.unit,
            y: 0.5 + (crankMiddle.y + 90 * Math.sin(angle) - stirlingView.y) / stirlingView.unit,
            amplitude: 0,
            holds,
          },
        ],
        world,
      ),
    frame = () => adapter.advance(1 / 60, {} as GPUBuffer, 0);
  for (let k = 0; k < 60; k++) {
    frame();
  }
  expect(adapter.stirling!.angle).toBe(0);
  // One and a half turns a second in the picture.
  for (let k = 0; k <= 260; k++) {
    hold((2 * Math.PI * 1.5 * k) / 60);
    frame();
  }
  const { reading } = adapter.stirling!;
  expect(reading.rpm).toBeGreaterThan(300);
  expect(reading.rpm).toBeLessThan(420);
  expect(reading.hand).toBeGreaterThan(1);
  expect(reading.gas).toBeLessThan(0);
  expect(reading.loop.length).toBeGreaterThan(80);
  hold(0, false);
  const { angle } = adapter.stirling!;
  frame();
  expect(adapter.stirling!.angle).toBeGreaterThan(angle + 0.05);
});
