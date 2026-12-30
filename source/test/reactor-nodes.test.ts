import { expect, test } from 'vite-plus/test';

import { allLate, createNeutrons, lateRates, lateShares } from '../model/neutron-nodes';
import { coreLaw, createCore, hasFuel } from '../model/reactor-nodes';

/** A bare block of one material, 345 cm wide and 390 high, in boxes of so many cm. */
function block(wide = 23, high = 16.25) {
  const neutrons = createNeutrons({
      nx: Math.round(345 / wide),
      ny: Math.round(345 / wide),
      nz: Math.round(390 / high),
      fuel: () => true,
      wide,
      high,
      beyond: 0,
    }),
    { section } = neutrons,
    bends = 2 * (Math.PI / 345) ** 2 + (Math.PI / 390) ** 2;
  section.takesFast.fill(0.0095);
  section.takesSlow.fill(0.1);
  section.slows.fill(0.0174);
  section.bornFast.fill(0.0062);
  section.bornSlow.fill(0.12);
  return {
    neutrons,
    exact: (0.0062 + (0.12 * 0.0174) / (0.1 + 0.4 * bends)) / (0.0095 + 0.0174 + 1.4 * bends),
  };
}

test('a bare block multiplies as the formula says, and four times closer with halved boxes', () => {
  const [coarse, fine] = [1, 2].map((split) => {
    const { neutrons, exact } = block(23 / split, 16.25 / split);
    return neutrons.multiplies(2000) - exact;
  });
  expect(Math.abs(coarse)).toBeLessThan(6e-5);
  expect(fine / coarse).toBeGreaterThan(0.2);
  expect(fine / coarse).toBeLessThan(0.3);
});

test('more reactivity jumps at once and then climbs with the period of the in-hour equation, for any step', () => {
  const { neutrons } = block(34.5, 39),
    k = neutrons.multiplies(2000),
    { section } = neutrons,
    set = (reactivity: number) => {
      section.bornFast.fill(0.0062 / k / (1 - reactivity));
      section.bornSlow.fill(0.12 / k / (1 - reactivity));
    },
    all = () => neutrons.fast.reduce((sum, one) => sum + one, 0);
  set(0);
  const { held, born } = neutrons.balance(),
    life = held / born;
  // 20 millionths of a second, as in water reactors.
  expect(life).toBeGreaterThan(1e-5);
  expect(life).toBeLessThan(4e-5);
  const flat = neutrons.fast.slice(),
    flatSlow = neutrons.slow.slice(),
    reactivity = 0.002,
    // The one rate above zero at which life · rate + the late shares make up the reactivity.
    inHour = () => {
      let [low, high] = [0, 10];
      for (let n = 0; n < 60; n++) {
        const rate = (low + high) / 2,
          needs =
            life * rate +
            lateShares.reduce((sum, share, i) => sum + (share * rate) / (rate + lateRates[i]), 0);
        [low, high] = needs < reactivity ? [rate, high] : [low, rate];
      }
      return low;
    };
  for (const dt of [1 / 30, 1 / 60]) {
    neutrons.fast.set(flat);
    neutrons.slow.set(flatSlow);
    set(0);
    neutrons.settleLate();
    set(reactivity);
    const run = (seconds: number) => {
      for (let t = 0; t < seconds - dt / 2; t += dt) {
        neutrons.begin();
        neutrons.solve(dt, 0, 3);
        neutrons.close(dt);
      }
      return all();
    };
    const before = flat.reduce((sum, one) => sum + one, 0);
    // The jump of the textbook, and what the late neutrons add to it in the first moment.
    const quick = lateShares.reduce((sum, share, i) => sum + share * lateRates[i], 0),
      jump =
        (allLate / (allLate - reactivity)) *
        Math.exp((0.2 * quick * reactivity) / allLate / (allLate - reactivity));
    expect(run(0.2) / before / jump).toBeGreaterThan(0.98);
    expect(run(0) / before / jump).toBeLessThan(1.02);
    const from = run(40),
      rate = Math.log(run(5) / from) / 5;
    expect(rate / inHour()).toBeGreaterThan(0.98);
    expect(rate / inHour()).toBeLessThan(1.02);
  }
});

/** Settled at full power once: the second test takes it on from where the first one left it, still at full power. */
const core = createCore();
core.place([0.15, 0, 0, 0]);
const k = core.settle(1);

test('193 assemblies are critical at full power, stay there, and all the heat leaves with the water', () => {
  let columns = 0;
  for (let n = 0; n < 225; n++) {
    columns += Number(hasFuel(n % 15, Math.floor(n / 15)));
  }
  expect(columns).toBe(193);
  expect(k).toBeCloseTo(1, 4);
  core.advance(10, 1 / 10);
  const { power, intoWater, plant, hottestFuel, dry } = core.reading;
  expect(power).toBeCloseTo(1, 2);
  expect(intoWater / 3850 / power).toBeCloseTo(1, 2);
  expect(plant.hot - plant.cold).toBeGreaterThan(33);
  expect(plant.hot - plant.cold).toBeLessThan(38);
  expect(hottestFuel).toBeLessThan(1300);
  expect(dry).toBe(0);
});

test('after a shutdown power, stored heat and decay heat balance, and xenon peaks as its equations say', () => {
  const mean = (field: Float64Array) => field.reduce((sum, one) => sum + one, 0) / field.length,
    metres = 193 * coreLaw.rods * 3.9,
    stored = () => metres * (coreLaw.fuelHolds * mean(core.fuel) + coreLaw.cladHolds * mean(core.clad)),
    [iodine, xenon] = [mean(core.iodine), mean(core.xenon)];
  core.drop();
  let made = 0,
    taken = 0;
  const before = stored(),
    late = 0.0658;
  for (let n = 0; n < 300; n++) {
    core.advance(1 / 10, 1 / 10);
    const { power, decay, intoWater } = core.reading;
    made += (3850 * ((1 - late) * power + decay)) / 10;
    taken += intoWater / 10;
  }
  expect(taken / (made + before - stored())).toBeCloseTo(1, 2);
  expect(core.reading.power).toBeLessThan(0.01);
  // Way and Wigner after half a minute.
  expect(core.reading.decay / (0.066 * 30 ** -0.2)).toBeGreaterThan(0.8);
  expect(core.reading.decay / (0.066 * 30 ** -0.2)).toBeLessThan(1.25);
  // Without flux: iodine turns into xenon, which decays more slowly.
  const [a, b] = [coreLaw.iodineRate, coreLaw.xenonRate],
    exact = (t: number) =>
      xenon * Math.exp(-b * t) + ((a * iodine) / (a - b)) * (Math.exp(-b * t) - Math.exp(-a * t));
  let peak = 0,
    when = 0;
  for (let hour = 0.5; hour <= 11; hour += 0.5) {
    core.advance(1800, 300);
    const now = mean(core.xenon);
    expect(now / exact(hour * 3600)).toBeCloseTo(1, 1);
    if (now > peak) {
      peak = now;
      when = hour;
    }
  }
  expect(when).toBeGreaterThan(6);
  expect(when).toBeLessThan(11);
  expect(peak / xenon).toBeGreaterThan(1.3);
});

test('half the step gives the same climb when rods are pulled, and the power settles by itself', () => {
  const [coarse, fine] = [1 / 10, 1 / 20].map((dt) => {
    const half = createCore();
    half.turn({ guarded: false });
    half.place([1, 0, 0, 0]);
    half.settle(0.5);
    half.move(0, 0);
    return [6, 6].map((seconds) => {
      half.advance(seconds, dt);
      return half.reading.power;
    });
  });
  coarse.forEach((power, n) => expect(power / fine[n]).toBeCloseTo(1, 1));
});
