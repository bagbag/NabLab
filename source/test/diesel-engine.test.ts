import { expect, test } from 'vite-plus/test';

import { createDieselEngine, dieselDelay, dieselGap, type DieselHands } from '../model/diesel-engine';
import { createPetrolEngine } from '../model/petrol-engine';

/** A cycle once the gas that stays has settled. */
const settled = (hands: Partial<DieselHands> = {}, by = Math.PI / 360, cycles = 3) => {
    const engine = createDieselEngine(hands);
    for (let k = 1; k < cycles; k++) {
      engine.run(undefined, by);
    }
    return engine.run(undefined, by);
  },
  mid = settled(),
  full = settled({ fuel: 24 }),
  over = settled({ fuel: 34 });

test('without losses it gives the work of the ideal diesel cycle', () => {
  for (const compression of [15, 17, 20]) {
    for (const fuel of [10, 25]) {
      const engine = createDieselEngine(
          { compression, fuel },
          { constant: true, sealed: true, insulated: true, isobaric: true },
        ),
        mass = engine.gas.mass,
        one = engine.run(undefined, Math.PI / 3600),
        cutoff = 1 + one.released / (mass * (287 / 0.4) * 1.4 * 340 * compression ** 0.4);
      expect(one.work / one.released).toBeCloseTo(
        1 - (cutoff ** 1.4 - 1) / (1.4 * (cutoff - 1) * compression ** 0.4),
        3,
      );
    }
  }
});

test('the fuel’s heat is found again in work, walls, exhaust and what did not burn', () => {
  for (const hands of [{}, { fuel: 34 }, { engine: -20, skin: 0, air: -20, speed: 200 }]) {
    const engine = createDieselEngine(hands);
    engine.run();
    const { paid, work, lost, exhausted, unburnt, drift } = engine.run();
    expect((work + lost + exhausted + unburnt + drift) / paid).toBeCloseTo(1, 3);
  }
});

test('it lights about as soon as Stringer’s spray measurements say', () => {
  // Stringer, Clarke and Clarke 1969: 0.0405 p^-0.757 e^(5470/T) ms, diesel fuel, 30 to 60 bar, 770 to 980 K; as tabled
  // in https://www.sciencedirect.com/science/article/pii/S2352484721007253
  for (const bar of [30, 45, 60]) {
    for (const heat of [770, 875, 980]) {
      const ratio = (1000 * dieselDelay(heat, bar * 1e5)) / (0.0405 * bar ** -0.757 * Math.exp(5470 / heat));
      expect(ratio).toBeGreaterThan(0.6);
      expect(ratio).toBeLessThan(1.25);
    }
  }
});

test('warm and at middle load its numbers are those of a small diesel without a charger', () => {
  expect(mid.consumption).toBeGreaterThan(220);
  expect(mid.consumption).toBeLessThan(280);
  expect(mid.peak.bar).toBeGreaterThan(55);
  expect(mid.peak.bar).toBeLessThan(90);
  expect(mid.rise).toBeGreaterThan(3);
  expect(mid.rise).toBeLessThan(10);
  expect(mid.delay!.ms).toBeGreaterThan(0.4);
  expect(mid.delay!.ms).toBeLessThan(1.3);
  expect(mid.exhaustHeat).toBeGreaterThan(350);
  expect(mid.exhaustHeat).toBeLessThan(550);
  expect(full.exhaustHeat).toBeGreaterThan(550);
  expect(full.exhaustHeat).toBeLessThan(750);
});

test('a longer delay mixes more fuel ahead of the flame and raises the pressure harder', () => {
  const early = settled({ start: 30 }),
    weak = settled({ injection: 300 });
  expect(early.delay!.ms).toBeGreaterThan(1.5 * mid.delay!.ms);
  expect(early.premixed).toBeGreaterThan(mid.premixed + 0.3);
  expect(early.rise).toBeGreaterThan(1.7 * mid.rise);
  expect(weak.rise).toBeLessThan(0.6 * mid.rise);
});

test('the best start of injection lies inside its range at 2000 turns and is earlier at 3500', () => {
  const best = [2000, 3500].map((speed) => {
    const starts = [0, 4, 8, 12, 16, 20, 24, 28],
      torques = starts.map((start) => settled({ speed, start }).torque);
    return starts[torques.indexOf(Math.max(...torques))]!;
  });
  expect(best[0]).toBeGreaterThan(0);
  expect(best[0]).toBeLessThan(20);
  expect(best[1]).toBeGreaterThan(best[0]!);
});

test('too much fuel smokes and higher injection pressure smokes less', () => {
  expect(mid.soot).toBeLessThan(80);
  expect(full.soot).toBeGreaterThan(2 * mid.soot);
  expect(over.soot).toBeGreaterThan(4 * full.soot);
  expect(settled({ injection: 1600 }).soot).toBeLessThan(0.5 * mid.soot);
  expect(settled({ injection: 300 }).soot).toBeGreaterThan(2 * mid.soot);
});

test('cold it fails without the glow plug, and with it lights and pulls', () => {
  const cranked = (heat: number, glow: boolean) =>
    settled({ engine: heat, skin: heat < 0 ? 0 : 120, air: heat, glow, speed: 200, start: 5 });
  expect(cranked(20, false).brake).toBeGreaterThan(0);
  expect(cranked(-20, false).released).toBe(0);
  expect(cranked(-20, true).brake).toBeGreaterThan(0);
});

test('at part load it turns more of its fuel into work than the throttled petrol engine', () => {
  const petrol = createPetrolEngine({ throttle: 0.15, spark: 29, speed: 2000 });
  let asked = petrol.run(undefined, Math.PI / 360);
  for (let k = 0; k < 3; k++) {
    asked = petrol.run(undefined, Math.PI / 360);
  }
  // The fuel that gives the same torque.
  let [low, high] = [4, 24];
  for (let k = 0; k < 8; k++) {
    const fuel = (low + high) / 2;
    [low, high] = settled({ fuel }).torque < asked.torque ? [fuel, high] : [low, fuel];
  }
  const same = settled({ fuel: low });
  expect(same.torque / asked.torque).toBeCloseTo(1, 1);
  expect(same.efficiency).toBeGreaterThan((1.25 * asked.brake) / asked.paid);
});

test('the bench’s half degree a step is fine enough', () => {
  const fine = settled({}, Math.PI / 1800);
  expect(mid.torque / fine.torque).toBeCloseTo(1, 1);
  expect(mid.peak.bar / fine.peak.bar).toBeCloseTo(1, 1);
  expect(Math.abs(mid.delay!.angle - fine.delay!.angle)).toBeLessThan(0.6);
});

test('the gap above the piston stays open over the whole range of compression', () => {
  expect(dieselGap(20)).toBeGreaterThan(0.001);
});
