import { expect, test } from 'vite-plus/test';

import { pistonAt } from '../model/engine-crank';
import { machines } from '../model/engine-machine';
import { createPetrolEngine, gapOf, petrol, type PetrolHands } from '../model/petrol-engine';
import { createKnockField } from '../model/petrol-knock';

const settled = (hands: Partial<PetrolHands>, quiet = false) => {
    const engine = createPetrolEngine(hands, { quiet });
    for (let k = 0; k < 3; k++) {
      engine.run(undefined, Math.PI / 720);
    }
    return engine.run(undefined, Math.PI / 1440);
  },
  speeds = [1500, 3000, 5000] as const,
  /** Torque over ignition, without knocking. */
  sweeps = speeds.map((speed) => {
    const runs = Array.from({ length: 15 }, (_, k) => ({
      spark: 4 + 3 * k,
      ...settled({ speed, spark: 4 + 3 * k }, true),
    }));
    return runs.reduce((best, one) => (one.torque > best.torque ? one : best));
  });

test('without losses it gives the work of the ideal cycle', () => {
  const { fresh, burnt } = petrol,
    [cold, hot] = [fresh, burnt].map(({ gas, gamma }) => gas / (gamma - 1));
  for (const compression of [7, 9, 11]) {
    const one = createPetrolEngine(
        { compression, spark: 0.1 },
        { sealed: true, insulated: true, instant: true, quiet: true },
      ).run(),
      squeezed = 340 * compression ** (fresh.gamma - 1),
      fired = (cold! * squeezed + one.released / one.trapped + (hot! - cold!) * 298) / hot!,
      left = fired * compression ** (1 - burnt.gamma);
    expect(one.work / one.released).toBeCloseTo(
      ((hot! * (fired - left) - cold! * (squeezed - 340)) * one.trapped) / one.released,
      3,
    );
  }
});
test('the best ignition lies 10 to 40 degrees before the top, earlier at higher speed, and its pressure peaks 10 to 22 after it', () => {
  expect(sweeps.map(({ spark }) => spark)).toEqual(
    sweeps.map(({ spark }) => spark).toSorted((a, b) => a - b),
  );
  for (const { spark, peak } of sweeps) {
    expect(spark).toBeGreaterThan(10);
    expect(spark).toBeLessThan(41);
    expect(peak.angle).toBeGreaterThan(10);
    expect(peak.angle).toBeLessThan(22);
  }
});
test('it burns over nearly the same angle at every speed', () => {
  const long = sweeps.map(({ burns }) => burns.to - burns.from);
  expect(Math.max(...long) / Math.min(...long)).toBeLessThan(1.2);
});
test('it knocks when lit early, squeezed hard or fed low octane, and then too early costs power', () => {
  const rest = (hands: Partial<PetrolHands>) => settled(hands).knock?.share ?? 0,
    usual = { spark: 20, octane: 91, compression: 9.5 };
  expect(rest({ ...usual, spark: 14 })).toBe(0);
  expect(rest({ ...usual, spark: 34 })).toBeGreaterThan(rest(usual) + 0.1);
  expect(rest({ ...usual, compression: 11.5 })).toBeGreaterThan(rest(usual) + 0.1);
  expect(rest({ ...usual, octane: 85 })).toBeGreaterThan(rest(usual) + 0.1);
  expect(settled({ ...usual, spark: 42 }).torque).toBeLessThan(settled({ ...usual, spark: 30 }).torque - 0.5);
});
test('the heat paid for is found again in work, walls and exhaust', () => {
  const engine = createPetrolEngine({ spark: 18 });
  for (let k = 0; k < 4; k++) {
    engine.run();
  }
  const { paid, released, work, lost } = engine.run();
  expect(released / paid).toBeGreaterThan(0.95);
  expect(released / paid).toBeLessThan(1.02);
  expect(work / paid).toBeGreaterThan(0.25);
  expect((work + lost) / paid).toBeLessThan(0.75);
});
test('once it knocks the pressure rings at the domed bore’s first sideways tone and no gas is lost', () => {
  const engine = createPetrolEngine({ spark: 30 });
  for (let k = 0; k < 3; k++) {
    engine.run(undefined, Math.PI / 720);
  }
  engine.begin();
  while (!(engine.flame.lit && engine.rest.near[0]! >= 0.97)) {
    engine.step(Math.PI / 1800);
  }
  const waves = createKnockField(engine, 2.8e6, () => 6),
    start = waves.sums().mass,
    sides: (readonly [number, number])[] = [];
  let speed = 0;
  while (waves.time < 1.1e-3) {
    waves.step();
    const [left, right] = [waves.at(1, 0), waves.at(62, 0)];
    if (waves.time > 2e-4) {
      sides.push([waves.time, waves.plain[3]![left]! - waves.plain[3]![right]!]);
    }
    speed = Math.sqrt((1.24 * waves.plain[3]![waves.at(20, 4)]!) / waves.plain[0]![waves.at(20, 4)]!);
  }
  expect(waves.sums().mass / start).toBeCloseTo(1, 6);
  let best = [0, 0];
  for (let hertz = 3000; hertz < 14000; hertz += 100) {
    const sum = [Math.cos, Math.sin].map((wave) =>
        sides.reduce(
          (all, [t, p], k) => all + (k ? (t - sides[k - 1]![0]) * p * wave(2 * Math.PI * hertz * t) : 0),
          0,
        ),
      ),
      size = Math.hypot(...sum);
    best = size > best[0]! ? [size, hertz] : best;
  }
  // (r h p')' / (r h) - p / r² = -k² p with p' = 0 at the wall, h the chamber's height.
  const radius = machines.small.bore / 2,
    ball = (radius * radius) / 2 / machines.small.roof + machines.small.roof / 2,
    under = gapOf(engine.hands.compression) + pistonAt(machines.small.crank, 0.3),
    high = (r: number) => Math.sqrt(ball * ball - r * r) - ball + machines.small.roof + under,
    slope = (k: number) => {
      let [r, p, q] = [radius / 400, radius / 400, 1];
      const by = (radius - r) / 4000;
      for (let n = 0; n < 4000; n++) {
        q += by * (-q / r + (q * r) / Math.sqrt(ball * ball - r * r) / high(r) + p / r / r - k * k * p);
        p += by * q;
        r += by;
      }
      return q;
    };
  let [low, top] = [1 / radius, 3 / radius];
  for (let n = 0; n < 40; n++) {
    [low, top] = slope((low + top) / 2) > 0 ? [(low + top) / 2, top] : [low, (low + top) / 2];
  }
  expect(best[1]! / ((low * speed) / 2 / Math.PI)).toBeGreaterThan(0.88);
  expect(best[1]! / ((low * speed) / 2 / Math.PI)).toBeLessThan(1.12);
});

test('in the shape of the octane rating’s engine, fuel of 90 begins to knock where that engine does', () => {
  const degrees = (angle: number) => (angle * Math.PI) / 180,
    { small } = machines,
    // CFR F1: 82.55 by 114.3 mm, a flat head, intake shut 34° after the bottom; run at 600 rpm, spark 13° before the top.
    rating = {
      ...small,
      bore: 0.08255,
      crank: { radius: 0.05715, rod: 0.254 },
      roof: 0.002,
      plug: 0.001,
      intake: { ...small.intake, opens: degrees(370), shuts: degrees(574) },
      exhaust: { ...small.exhaust, opens: degrees(140), shuts: degrees(375) },
    },
    knocks = (compression: number) => {
      const engine = createPetrolEngine(
        { speed: 600, spark: 13, compression, octane: 90, mixture: 1.07, throttle: 1 },
        {},
        undefined,
        rating,
      );
      for (let k = 0; k < 5; k++) {
        engine.run();
      }
      return engine.run().knock?.share ?? 0;
    };
  // Its knock at this compression is what rates a fuel as 90; a little below it there is all but none.
  expect(knocks(6.7)).toBeGreaterThan(0.03);
  expect(knocks(6.7)).toBeLessThan(0.15);
  expect(knocks(5.75)).toBeLessThan(0.02);
});
