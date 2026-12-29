import { expect, test } from 'vitest';

import { locoGear, locoRods, type LocoUnit } from '../model/loco-gear';
import { locoSizes } from '../model/loco-sizes';
import type { Point } from '../model/solid-shapes';

const far = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot(bx - ax, by - ay),
  turn = Array.from({ length: 72 }, (_, k) => (k * Math.PI) / 36),
  units: LocoUnit[] = ['rear', 'front'];

test.each(units)('every rod of the %s unit keeps its length, wherever crank and lever stand', (unit) => {
  const its = locoRods(unit),
    axle: Point = [its.main, locoSizes.wheels.driver];
  for (const lever of [-1, -0.4, 0, 0.6, 1]) {
    for (const angle of turn) {
      const gear = locoGear(unit, angle, lever);
      for (const [long, a, b] of [
        [its.crank, axle, gear.pin],
        [locoSizes.mainRod, gear.pin, gear.cross],
        [its.throws, axle, gear.eccentric],
        [its.eccentricRod, gear.eccentric, gear.foot],
        [locoSizes.gear.down, its.hang, gear.foot],
        [its.radiusRod, gear.block, gear.radius],
        [its.lever, gear.leverFoot, gear.radius],
        [its.share * its.lever, gear.valvePin, gear.radius],
        [its.union, gear.armFoot, gear.leverFoot],
        [its.arm, its.shaft, gear.tip],
        [its.hanger, gear.tip, gear.held],
        [its.held, gear.block, gear.held],
      ] as const) {
        expect(Math.abs(far(a, b) - long)).toBeLessThan(1e-5);
      }
      expect(gear.valvePin[1]).toBe(locoSizes[unit].valve.y);
    }
  }
});

test.each(units)(
  'the %s piston stays between its covers, and the valve opens by its lead at each end',
  (unit) => {
    const { cylinder, valve } = locoSizes[unit],
      room = locoSizes.stroke / 2 + locoSizes.clearance / 2,
      middle = cylinder - locoSizes.gear.lever;
    for (const angle of turn) {
      expect(Math.abs(locoGear(unit, angle, 1).piston - cylinder)).toBeLessThan(room);
    }
    for (const lever of [1, 0.5, 0, -1]) {
      for (const [angle, way] of [
        [0, 1],
        [Math.PI, -1],
      ]) {
        // At a dead centre only the crosshead moves the valve, whatever the lever says.
        const off = way * (locoGear(unit, angle, lever).valvePin[0] - middle);
        expect(off - valve.lap).toBeGreaterThan(0);
        expect(off - valve.lap).toBeLessThan(0.007);
      }
    }
  },
);

test('the lever turns the engine round: the valve goes ahead of the crank or behind it', () => {
  const quarter = (lever: number) =>
    locoGear('rear', Math.PI / 2, lever).valvePin[0] - (locoSizes.rear.cylinder - locoSizes.gear.lever);
  expect(Math.sign(quarter(1))).toBe(-Math.sign(quarter(-1)));
  expect(Math.abs(quarter(1))).toBeGreaterThan(0.06);
});
