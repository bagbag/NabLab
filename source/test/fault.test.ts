import { describe, expect, it } from 'vitest';

import { createFault, faultGround, quakeCalm, quakeSlip } from '../model/fault';

const { shear, vs, moving, hold } = faultGround;
const ground = { cell: 0.375, seed: 1 };

describe('a fault between two plates', () => {
  it('stays still until something pushes', () => {
    const fault = createFault({ ...ground, columns: 64, rows: 32, ends: 4 });
    for (let k = 0; k < 200; k++) {
      fault.step(1);
    }
    expect(fault.wait()).toBe(Infinity);
    expect(Math.max(...fault.slip, ...fault.fields.vx.map(Math.abs))).toBe(0);
  });

  it('tears open more slowly than surface waves run', () => {
    const columns = 288,
      fault = createFault({ ...ground, columns, rows: 80, ends: 0 }),
      at = (i: number) => (i + 1 - columns / 2) * ground.cell,
      load = hold / 3,
      born: number[] = [];
    // A stretch of 10 km that is about to give way in a fault that holds three times the load.
    fault.state.rough = 1;
    fault.rough.forEach((_, i) => {
      fault.rough[i] = Math.abs(at(i)) < 5 ? Math.log((0.98 * load) / hold) : 0;
    });
    fault.state.load = moving + load;
    const near = columns / 2 - 1 + 24 / ground.cell,
      far = near + 24 / ground.cell;
    while (born[far] === undefined && fault.state.seconds < 60) {
      fault.step(0);
      for (const i of [near, far]) {
        if (fault.speed[i]! > quakeSlip) {
          born[i] ??= fault.state.seconds;
        }
      }
    }
    const share = 24 / (born[far]! - born[near]!) / vs;
    expect(share).toBeGreaterThan(0.65);
    expect(share).toBeLessThan(0.92);
  });

  it('slips as far as a crack of its length in a plate opens sideways', () => {
    const columns = 128,
      fault = createFault({ ...ground, columns, rows: 80, ends: 0 }),
      half = 3;
    fault.state.rough = 1;
    let loose = 0;
    fault.rough.forEach((_, i) => {
      const inside = Math.abs((i + 1 - columns / 2) * ground.cell) < half;
      loose += Number(inside);
      fault.rough[i] = inside ? -20 : 20;
    });
    fault.state.push = 35;
    for (let k = 0; k < 800; k++) {
      fault.step(20 / 800);
    }
    // 2 (1 - ν') Δτ a / μ, with ν' = 0.2 for a thin plate of Poisson's ratio 0.25.
    const crack = (1.6 * (fault.state.load - moving) * ((loose * ground.cell) / 2)) / shear;
    expect(Math.abs(fault.slip[columns / 2 - 1]! / crack - 1)).toBeLessThan(0.1);
  });

  it('has quakes of all sizes at uneven times, and each loads what is next to it', () => {
    const columns = 256,
      fault = createFault({ ...ground, columns, rows: 64, ends: 12 }),
      { state } = fault,
      sizes: number[] = [],
      years: number[] = [];
    let before = fault.slip.slice(),
      stress = before,
      shaking = false,
      loaded = 0;
    state.push = 35;
    while (state.years < 170) {
      if (!shaking) {
        before = fault.slip.slice();
        stress = before.map((_, i) => fault.stress(i));
        const wait = fault.wait();
        if (wait > 0.5) {
          state.load += (shear * 0.0175 * (wait - 0.4)) / faultGround.thick;
          state.years += wait - 0.4;
        }
      }
      fault.step(0.03);
      if (state.fastest > quakeSlip) {
        shaking = true;
      } else if (shaking && state.calm >= quakeCalm) {
        shaking = false;
        const slipped = [...fault.slip.keys()].filter(
          (i) => fault.sticks[i]! > 0.99 && fault.slip[i]! - before[i]! > 0.02,
        );
        if (slipped.length > 4) {
          sizes.push(slipped.length * ground.cell);
          years.push(state.years);
          const next = [slipped[0]! - 3, slipped.at(-1)! + 3];
          loaded += Number(next.some((i) => fault.stress(i) > stress[i]! + 0.1));
        }
      }
    }
    const waits = years.slice(1).map((year, i) => year - years[i]!);
    expect(sizes.filter((size) => size < 10).length).toBeGreaterThan(2);
    expect(Math.max(...sizes)).toBeGreaterThan(40);
    expect(Math.max(...waits)).toBeGreaterThan(3 * Math.min(...waits));
    expect(loaded).toBeGreaterThan(sizes.length / 2);
    // The ends creep along with the plates.
    expect(fault.slip[4]! / (state.years * 0.035)).toBeCloseTo(1, 0);
  });

  it('hides a part of its load in the grid without a trace', () => {
    const fault = createFault({ ...ground, columns: 32, rows: 96, ends: 0 }),
      { row } = fault,
      places = [1, 20, row, row + 1, 70, 94],
      gone = () => places.map((j) => fault.gone(5, j)),
      before = gone(),
      stress = fault.stress(5);
    fault.fold(5);
    expect(fault.state.load).toBe(moving - 5);
    for (let k = 0; k < 400; k++) {
      fault.step(0);
    }
    expect(fault.stress(5)).toBeCloseTo(stress, 4);
    gone().forEach((metres, k) => expect(metres).toBeCloseTo(before[k]!, 4));
    expect(Math.max(...fault.fields.vx.map(Math.abs))).toBeLessThan(1e-5);
  });

  it('lets water soak in over years, which sets off a fault that only just held', () => {
    const fault = createFault({ ...ground, columns: 64, rows: 48, ends: 0 }),
      { state } = fault;
    state.water = 0.5;
    state.push = 35;
    fault.step(1);
    expect(state.wet).toBeCloseTo(faultGround.soaks);
    let slipped = 0;
    for (let k = 0; k < 3000 && !slipped; k++) {
      fault.step(0.02);
      slipped = state.fastest > quakeSlip ? state.years : 0;
    }
    const dry = createFault({ ...ground, columns: 64, rows: 48, ends: 0 });
    dry.state.push = 35;
    expect(slipped).toBeGreaterThan(0);
    expect(slipped).toBeLessThan(dry.wait() / 2);
  });
});
