import { describe, expect, it } from 'vite-plus/test';

import { onSlope, snowSetupOf, snowslide, yieldTo, type SnowSim } from '../model/snowslide';

/** A short slab on coarse cells: about a thousand points. */
function hill(angle: number) {
  const whole = snowSetupOf({ angle, strength: 24, barrier: 0, place: 28 }, 0.3),
    setup = {
      ...whole,
      width: 40,
      height: 32,
      slope: { angle, foot: 34, radius: 4 },
      slab: { from: 3, to: 24, thick: 2.5, weak: 0.6, old: 0.6, taper: 3 },
      stands: [],
    };
  const sim = snowslide(setup),
    run = (seconds: number, damping = 0) => sim.step(Math.round(seconds / sim.dt), damping);
  run(1.2, 20);
  run(0.6);
  return { sim, run, saw: () => sim.cut(...onSlope(setup, 12, 0.9), 1.2) };
}
const broken = (sim: SnowSim) => {
  let sum = 0,
    all = 0;
  for (let i = 0; i < sim.count; i++) {
    if (sim.weak[i] === 1) {
      all++;
      sum += sim.broken[i]!;
    }
  }
  return sum / all;
};
const mean = (values: Float32Array) => values.reduce((sum, v) => sum + v, 0) / values.length;

describe('snow on a slope', () => {
  it('brings any stress back to the edge of what snow bears', () => {
    const [cohesion, friction, hard] = [0.2, 1, 12_000];
    for (const [p, q] of [
      [-9000, 0],
      [2000, 30_000],
      [40_000, 5000],
    ] as const) {
      const [p1, q1] = yieldTo(p, q, hard, cohesion, friction, 8e5, 4e5),
        edge = (friction * hard * (1 + cohesion)) ** 2 / 4,
        over = (1 + 2 * cohesion) * q1 * q1 + friction ** 2 * (p1 + cohesion * hard) * (p1 - hard);
      expect(Math.abs(over / edge)).toBeLessThan(1e-3);
      expect(Math.sign(q1)).toBe(Math.sign(q));
    }
    expect(yieldTo(1000, 1000, 12_000, 0.2, 1, 8e5, 4e5)).toEqual([1000, 1000]);
    expect(yieldTo(1000, 1000, 0, 0.2, 1, 8e5, 4e5)).toEqual([0, 0]);
  });

  it('holds at rest without work, then breaks along the whole layer and slides once it is cut', () => {
    const { sim, run, saw } = hill(38),
      before = sim.work;
    expect(broken(sim)).toBe(0);
    expect(sim.awake.every((tile) => tile === 0)).toBe(true);
    run(0.2);
    expect(sim.work).toBe(before);
    const start = mean(sim.px);
    saw();
    expect(broken(sim)).toBeLessThan(0.3);
    run(2.5);
    expect(broken(sim)).toBeGreaterThan(0.95);
    expect(start - mean(sim.px)).toBeGreaterThan(1);
  });

  it('settles with a thump on a gentle slope but does not slide', () => {
    const { sim, run, saw } = hill(15),
      start = mean(sim.px),
      high = mean(sim.py);
    saw();
    run(2);
    expect(broken(sim)).toBeGreaterThan(0.6);
    expect(mean(sim.py)).toBeLessThan(high - 0.05);
    expect(start - mean(sim.px)).toBeLessThan(0.15);
  });
});
