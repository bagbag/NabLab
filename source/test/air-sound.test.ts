// Fire, frying and rushing air: louder with more of it, silent without.
import { expect, test } from 'vite-plus/test';

import { createWindListener, fanSounds, roomAirSounds } from '../model/air-sound';
import { crackSound, createFireListener, fryingSounds, type Crack } from '../model/fire-sound';
import { panLayout } from '../model/pan-scene';
import { createPanGauge } from '../runtime/pan-gauge';

const level = (all: readonly Readonly<{ level: number }>[]) => all.reduce((sum, one) => sum + one.level, 0);

/** What a fire of this heat is like for a minute, `heard` of it on the left and right of the microphone. */
const burn = (heat: number, heard: readonly [number, number] = [heat / 2, heat / 2]) => {
  const listen = createFireListener(),
    cracks = new Map<number, Crack>();
  let roar = 0;
  for (let k = 0; k < 3600; k++) {
    const { sounds, steady } = listen(k / 60, { heard, all: heat });
    sounds.forEach(({ at, of }) => of.kind === 'crack' && cracks.set(at, of.of));
    roar = level(steady!);
  }
  return { cracks: cracks.size, roar, each: [...cracks.values()] };
};

test('a hotter fire roars and cracks more, and one that is out is silent', () => {
  const [out, low, high] = [0, 0.05, 0.15].map((heat) => burn(heat));
  expect(out).toEqual({ cracks: 0, roar: 0, each: [] });
  expect(low.cracks).toBeGreaterThan(20);
  expect(high.cracks).toBeGreaterThan(1.5 * low.cracks);
  expect(high.roar).toBeGreaterThan(1.5 * low.roar);
});

test('from afar and beside it a fire is softer and wood cracks as often, softer and from its side', () => {
  const start = burn(0.05),
    aside = burn(0.05, [0, 0.015]);
  expect(start.each.every(({ loud }) => loud === 1)).toBe(true);
  expect(aside.cracks).toBe(start.cracks);
  expect(aside.roar).toBeLessThan(0.7 * start.roar);
  expect(aside.each.every(({ loud, side }) => loud! < 0.7 && side > 0)).toBe(true);
});

test('a crack is a dry click that begins after a silence, louder the larger it is', () => {
  const rate = 24000,
    most = (wave: Float32Array) => wave.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0),
    [left, right] = crackSound({ size: 0.9, side: 0.5, seed: 3 }, rate);
  expect(most(left.subarray(0, 0.055 * rate))).toBe(0);
  expect(most(right)).toBeGreaterThan(most(left));
  expect(most(left.subarray(-0.02 * rate))).toBeLessThan(0.02 * most(left));
  expect(most(crackSound({ size: 0.1, side: 0.5, seed: 3 }, rate)[0])).toBeLessThan(0.3 * most(left));
});

test('food sizzles once its pan is hotter than boiling water, until its water is gone', () => {
  const size = 40,
    [nx, ny] = [2 * size, size],
    fry = (celsius: number) => {
      const gauge = createPanGauge(nx, ny, size),
        metal = new Float32Array(nx * ny).fill(celsius);
      return Array.from({ length: 1200 }, (_, k) => gauge(metal, k / 10)[0].boils);
    };
  expect(Math.max(...fry(95))).toBe(0);
  const boils = fry(180);
  expect(boils[0]).toBe(0);
  expect(Math.max(...boils)).toBeGreaterThan(0.4);
  expect(boils.at(-1)).toBeLessThan(0.02);
  expect(level(fryingSounds(panLayout.pans.map(() => 0)))).toBe(0);
});

/** The rush of a body after so many seconds in the wind. */
const blown = (seconds: number, drag: number, wind = 1) => {
  const listen = createWindListener();
  let heard = 0;
  for (let k = 0; k <= 60 * seconds; k++) {
    heard = level(listen(k / 60, [{ id: 'wing', drag, wind, side: 0 }], 1));
  }
  return heard;
};

test('air rushes louder and higher the faster it is, and still air is silent', () => {
  const air = {
    fan: (speed: number) => fanSounds(speed, 0),
    room: (speed: number) => roomAirSounds(speed, 0),
  };
  for (const sounds of Object.values(air)) {
    expect(level(sounds(0))).toBe(0);
    expect(level(sounds(1))).toBeGreaterThan(1.4 * level(sounds(0.5)));
  }
  const blades = (speed: number) =>
    fanSounds(speed, 0).flatMap((one) => ('hertz' in one ? one.hertz : []))[0];
  expect(blades(1)).toBeCloseTo(2 * blades(0.5));
});

test('the rush of a body swells up softly with the wind, its speed and what it drags', () => {
  expect(blown(0, 1)).toBe(0);
  expect(blown(0.1, 1)).toBeLessThan(0.4 * blown(5, 1));
  expect(blown(5, 1)).toBeGreaterThan(2 * blown(5, 0.2));
  expect(blown(5, 0.2, 1.3)).toBeGreaterThan(1.4 * blown(5, 0.2));
  // Swirls that push a car forward are heard too.
  expect(blown(5, -0.2)).toBeCloseTo(blown(5, 0.2));
});
