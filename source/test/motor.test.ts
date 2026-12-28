import { beforeAll, describe, expect, it } from 'vite-plus/test';

import { createSheet, steelReluctivity, type MagneticSheet } from '../model/magnetic-sheet';
import {
  motorAtRest,
  motorHolds,
  motorSlowdown,
  motorTurns,
  runMotor,
  sceneMachine,
  type MachineNumbers,
  fanDrag,
  lampOhms,
  lampWatts,
} from '../model/motor';
import {
  coilFluxes,
  createMachine,
  fieldShares,
  machine,
  machineFields,
  machineScale,
  machineTorque,
  magnetPotential,
  turnMagnet,
} from '../model/motor-field';

const mu0 = 4e-7 * Math.PI,
  wire = (x: number, y: number, at: number) => Number(Math.hypot(x - at, y) < 0.06);

describe('a flat sheet with coils and steel', () => {
  it('gives a coil of two wires the field of the formula between them', () => {
    const sheet = createSheet({
        cells: 64,
        metres: 0.05,
        open: true,
        iron: () => -1,
        reluctivity: 1,
        coils: [(x, y) => wire(x, y, -0.3) - wire(x, y, 0.3)],
      }),
      e = sheet.cell;
    sheet.solve([1000], 1, 60);
    const up = -(sheet.addedAt(e, 0) - sheet.addedAt(-e, 0)) / (2 * e),
      formula = (2 * mu0 * 1000) / (2 * Math.PI * 0.3 * 0.05);
    expect(up / formula).toBeGreaterThan(0.96);
    expect(up / formula).toBeLessThan(1.01);
  });

  it('fills a steel ring round a wire as its curve says', () => {
    const sheet = createSheet({
      cells: 64,
      metres: 0.05,
      iron: (x, y) => Math.min(0.6 - Math.hypot(x, y), Math.hypot(x, y) - 0.3),
      coils: [
        (x, y) => {
          const r = Math.hypot(x, y);
          return r < 0.15 ? 1 : r > 0.75 && r < 0.85 ? -1 : 0;
        },
      ],
    });
    // Before the knee and far beyond it.
    for (const amperes of [30, 1000]) {
      sheet.solve([amperes], 20, 8);
      let sum = 0;
      for (let k = 0; k < 30; k++) {
        const field = amperes / (2 * Math.PI * (0.305 + 0.01 * k) * 0.05);
        let b = 0;
        while (steelReluctivity(b * b) * b < mu0 * field) {
          b += 0.001;
        }
        sum += b / 30;
      }
      const mean = (sheet.addedAt(0.25, 0) - sheet.addedAt(0.65, 0)) / 0.3;
      expect(Math.abs(mean / sum - 1)).toBeLessThan(0.05);
    }
  });
});

describe('the machine of Ma and Zhu', () => {
  let sheet: MagneticSheet;
  beforeAll(() => {
    sheet = createMachine(72);
  });

  it('has the flux they give, and the scene counts with it', () => {
    turnMagnet(sheet, 0);
    sheet.solve([0, 0, 0], 16, 6);
    const [a, b, c] = coilFluxes(sheet);
    // 32 turns: 14.3 mWb in their Fig. 16.
    expect(Math.abs((32 * a) / 14.3e-3 - 1)).toBeLessThan(0.06);
    expect(Math.abs((sceneMachine.flux / motorTurns) * (1 / a) - 1)).toBeLessThan(0.03);
    expect(Math.abs(a + b + c) / a).toBeLessThan(0.01);
    sheet.solve([100, -50, -50], 12, 6);
    const own = (coilFluxes(sheet)[0] - a) / 100;
    expect(Math.abs((sceneMachine.inductance / motorTurns ** 2) * (1 / own) - 1)).toBeLessThan(0.2);
  });

  it('turns at 10 A with the torque they give, by energy and by the pull of the field', () => {
    let energy = 0,
      stress = 0;
    const angles = [0.2, 0.2 + (2 * Math.PI) / 3, 0.2 + (4 * Math.PI) / 3];
    for (const angle of angles) {
      const currents = [0, 1, 2].map((k) => -320 * Math.sin(angle - (2 * Math.PI * k) / 3)),
        e = sheet.cell,
        radius = 7 / (1000 * machineScale);
      turnMagnet(sheet, angle);
      sheet.solve(currents, 14, 6);
      energy += machineTorque(sheet, angle, currents) / 3;
      // Iron and coils pull on the magnet through any circle round its middle, with its field there as it is outside.
      const strength =
        magnetPotential(angle, 1.5 * Math.cos(angle + Math.PI / 2), 1.5 * Math.sin(angle + Math.PI / 2)) *
        1.5;
      for (let k = 0; k < 720; k++) {
        const at = (Math.PI * k) / 360,
          [c, s] = [Math.cos(at), Math.sin(at)],
          slope = (u: number, v: number) =>
            (sheet.addedAt(radius * c + e * u, radius * s + e * v) -
              sheet.addedAt(radius * c - e * u, radius * s - e * v)) /
            (2 * e),
          [outward, along] = [slope(-s, c), -slope(c, s)],
          [magnetOutward, magnetAlong] = [
            (strength * Math.cos(at - angle)) / radius ** 2,
            (strength * Math.sin(at - angle)) / radius ** 2,
          ];
        stress +=
          ((outward * along + outward * magnetAlong + magnetOutward * along) *
            radius ** 2 *
            2 *
            Math.PI *
            machineScale ** 2 *
            machine.length) /
          (720 * 3 * 1000 * mu0);
      }
    }
    expect(Math.abs(energy / 0.213 - 1)).toBeLessThan(0.07);
    expect(Math.abs(stress / energy - 1)).toBeLessThan(0.03);
  });

  it('is drawn from six solved fields as well as from one solved for the moment', () => {
    const small = createMachine(48),
      fields = machineFields(small, 8),
      angle = 0.7,
      currents = [60, -20, -40],
      shares = fieldShares(angle, currents);
    turnMagnet(small, angle);
    small.solve(currents, 20, 8);
    let off = 0,
      most = 0;
    small.added.forEach((value, i) => {
      const drawn = fields.reduce((sum, field, way) => sum + shares[way] * field[i], 0);
      off += (drawn - value) ** 2;
      most = Math.max(most, Math.abs(value));
    });
    expect(Math.sqrt(off / small.added.length) / most).toBeLessThan(0.02);
  });
});

const rpm = 30 / Math.PI;
/** What turns the magnet at a steady speed against its lamps, N·m, by the usual formula for such a machine. */
const steadyDrag = (m: MachineNumbers, lamps: number, speed: number) => {
  const all = m.resistance + lampOhms / lamps;
  return (1.5 * m.flux ** 2 * speed * all) / (all ** 2 + (speed * m.inductance) ** 2);
};

describe('turning', () => {
  it('runs as fast as a maxon EC-max 30 on 12 V, idle and loaded', () => {
    // Data sheet of motor 272766; measured between two of three coils in a star, so a coil of its own counts half as much again.
    const motor: MachineNumbers = {
        flux: 0.0129,
        resistance: 1.5 * 1.01,
        inductance: 1.5 * 0.088e-3,
        inertia: 11e-7,
        friction: 0.0129 * 0.202,
        cogging: 0,
      },
      battery = { kind: 'battery', volts: 12, inside: 0 } as const,
      state = motorAtRest();
    // Its time constant is 6.66 ms.
    runMotor(state, motor, battery, 0.00666);
    expect(Math.abs((state.speed * rpm) / (0.632 * 8700) - 1)).toBeLessThan(0.02);
    runMotor(state, motor, battery, 0.1);
    expect(Math.abs((state.speed * rpm) / 8700 - 1)).toBeLessThan(0.02);
    runMotor(state, motor, battery, 0.1, { load: 0.035 });
    expect(Math.abs((state.speed * rpm) / 6640 - 1)).toBeLessThan(0.02);
  });

  it('drags on the hand by the lamps it feeds, and what the hand puts in comes out', () => {
    const speed = 2 * Math.PI * motorSlowdown;
    let before = 0;
    for (const lamps of [0, 1, 2, 3, 4]) {
      const state = motorAtRest(),
        turn = (seconds: number, from: number) => {
          for (let t = 0; t < seconds - 1e-9; t += 0.001) {
            runMotor(state, sceneMachine, { kind: 'lamps', lamps }, 0.001, {
              hand: { angle: (from + t) * speed, speed },
            });
          }
        };
      turn(0.1, 0);
      const { hand, lamps: lit } = state.energy;
      turn(0.1, 0.1);
      const drag = (state.energy.hand - hand) / 0.1 / speed;
      expect(drag).toBeGreaterThan(before + 0.0015);
      before = drag;
      if (lamps) {
        expect(
          Math.abs(drag / (steadyDrag(sceneMachine, lamps, speed) + sceneMachine.friction) - 1),
        ).toBeLessThan(0.03);
        // Watts in each of the three lamps or rows.
        expect((state.energy.lamps - lit) / 0.1 / 3 / lamps).toBeGreaterThan(0.6);
      }
      const { energy } = state,
        out = energy.lamps + energy.wire + energy.friction,
        held = motorHolds(state, sceneMachine) - motorHolds(motorAtRest(), sceneMachine);
      expect(Math.abs((out + held) / energy.hand - 1)).toBeLessThan(1e-4);
    }
  });

  it('has lamps that glow on for a moment, with what the current left in them', () => {
    const state = motorAtRest(),
      speed = 2 * Math.PI * motorSlowdown,
      lamps = { kind: 'lamps', lamps: 2 } as const,
      light = () => lampWatts(state).reduce((sum, watts) => sum + watts, 0);
    runMotor(state, sceneMachine, lamps, 0.2, { hand: { angle: 0, speed } });
    const lit = light(),
      given = state.energy.lamps,
      kept = state.threads.reduce((sum, heat) => sum + heat, 0);
    // Off the coils, half a second and three seconds of the picture later.
    runMotor(state, sceneMachine, { kind: 'lamps', lamps: 0 }, 0.025);
    expect(light() / lit).toBeCloseTo(Math.exp(-1), 2);
    runMotor(state, sceneMachine, { kind: 'lamps', lamps: 0 }, 0.125);
    expect(light() / lit).toBeLessThan(0.01);
    expect((state.energy.lamps - given) / kept).toBeCloseTo(1, 1);
  });

  it('turns the fan more slowly than itself alone, and books what the air takes', () => {
    const state = motorAtRest(0.4);
    for (let k = 0; k < 400; k++) {
      runMotor(state, sceneMachine, { kind: 'battery', volts: 6 }, 0.001, {
        load: fanDrag * state.speed ** 2,
      });
    }
    expect(state.speed / (2 * Math.PI * motorSlowdown)).toBeGreaterThan(0.7);
    expect(state.speed / (2 * Math.PI * motorSlowdown)).toBeLessThan(0.85);
    const { battery, load, wire, friction } = state.energy,
      held = motorHolds(state, sceneMachine) - motorHolds(motorAtRest(0.4), sceneMachine);
    expect(load).toBeGreaterThan(0.5 * battery);
    expect(Math.abs((load + wire + friction + held) / battery - 1)).toBeLessThan(1e-4);
  });

  it('starts on the battery from anywhere, and let go rests where the teeth hold the magnet', () => {
    for (const angle of [0, 0.4, 1.3]) {
      const state = motorAtRest(angle);
      runMotor(state, sceneMachine, { kind: 'battery', volts: 6 }, 0.3);
      expect(state.speed / (2 * Math.PI * motorSlowdown)).toBeCloseTo(1, 1);
      const { energy } = state,
        out = energy.wire + energy.friction,
        held = motorHolds(state, sceneMachine) - motorHolds(motorAtRest(angle), sceneMachine);
      expect(Math.abs((out + held) / energy.battery - 1)).toBeLessThan(1e-4);
    }
    const state = motorAtRest(0.2);
    runMotor(state, sceneMachine, { kind: 'lamps', lamps: 0 }, 0.5);
    expect(state.speed).toBe(0);
    expect(state.angle).toBeGreaterThan(0.4);
    expect(state.angle).toBeLessThan(0.65);
  });
});
