/** What decides how an electric machine with three coils and a round magnet turns: SI units, per coil. */
export type MachineNumbers = Readonly<{
  /** The most flux of the magnet that all turns of a coil catch, Wb: also volts for each radian a second. */
  flux: number;
  /** Of the winding, ohms, and what its own current makes of flux while the three currents add up to 0, henries. */
  resistance: number;
  inductance: number;
  /** Of all that turns, kg m². */
  inertia: number;
  /** What slows it at any speed, and how hard the teeth pull the magnet six times a turn, N·m. */
  friction: number;
  cogging: number;
}>;

/** Set, so that turning by hand lights the lamps: turns of wire on each tooth. */
export const motorTurns = 100;
const /** Set: copper fills this share of a slot. */
  filled = 0.4,
  halfSlot = 108e-6,
  /** Once round a tooth, metres. */
  lap = 0.1,
  copper = 1.75e-8;

/** The scene's machine. Flux and inductance are worked out by `createMachine` (test/motor.test.ts holds them to it). */
export const sceneMachine: MachineNumbers = {
  flux: 0.458e-3 * motorTurns,
  resistance: (copper * lap * motorTurns ** 2) / (halfSlot * filled),
  inductance: 0.24e-6 * motorTurns ** 2,
  // Set: the magnet and its iron alone have a tenth of it, so a small flywheel sits on the shaft.
  inertia: 2e-5,
  friction: 0.002,
  // From Ma and Zhu's Fig. 18, calculated there: how the grid lies blurs what `machineTorque` gives, 0.002 to 0.004.
  cogging: 0.0037,
};

/** What hangs on each coil: lamps side by side, or a battery whose voltage reaches it as a sine in step with the
 * magnet: what electronics that switch fast make of it on average. Set; the switching itself is left out. */
export type Supply =
  | Readonly<{ kind: 'lamps'; lamps: number }>
  | Readonly<{ kind: 'battery'; volts: number; inside?: number }>;
/** Set: a lamp's ohms (one for a bicycle, 6 V and 3 W), and those of battery and electronics. */
export const lampOhms = 12;
const batteryOhms = 3.4,
  /**
   * Set: how fast the hand holds the magnet, N·m a radian, and the most it can turn it by, N·m. So soft that the magnet is
   * seen to stay behind when it is hard to turn, and beyond that the hand slips.
   */
  hold = 0.12,
  grip = 0.15;

/** Set: seconds in which a lamp's thread loses most of its heat, so half a second of the picture. Its ohms stay the same, hot or cold. */
const cooling = 0.025;
/** What the lamps of each coil give off, W. */
export const lampWatts = ({ threads }: MotorState) => threads.map((heat) => heat / cooling);
/** How brightly a lamp is drawn, 0 to 1. Set: an eye sees a faint light well, so a tenth of its watts is a third of it. */
export const lampGlow = (watts: number) => watts / (watts + 0.2);

/**
 * What a fan on the shaft takes for each (radian a second)², N·m. Set: 3 W at 1000 turns a minute, as one 28 cm across does. It
 * is drawn smaller, so that the street stays in sight.
 */
export const fanDrag = 2.6e-6;

/** The picture shows a machine this many times slower than it runs. */
export const motorSlowdown = 20;

export type MotorState = {
  angle: number;
  speed: number;
  readonly currents: [number, number, number];
  /** The heat in the glowing threads of each coil's lamps, J. */
  readonly threads: [number, number, number];
  /** Joules since the start: from the hand and the battery, given off by the lamps, taken by the load, and into warm wire and friction. */
  readonly energy: {
    hand: number;
    battery: number;
    lamps: number;
    load: number;
    wire: number;
    friction: number;
  };
};
export const motorAtRest = (angle = 0): MotorState => ({
  angle,
  speed: 0,
  currents: [0, 0, 0],
  threads: [0, 0, 0],
  energy: { hand: 0, battery: 0, lamps: 0, load: 0, wire: 0, friction: 0 },
});
const middles = [0, 1, 2].map((k) => (2 * Math.PI * k) / 3);

/** The energy in what moves, flows and glows, and that which the teeth hold, J. */
export const motorHolds = ({ angle, speed, currents, threads }: MotorState, m: MachineNumbers) =>
  0.5 * m.inertia * speed ** 2 +
  0.5 * m.inductance * currents.reduce((sum, i) => sum + i * i, 0) +
  (m.cogging / 6) * Math.cos(6 * angle) +
  threads.reduce((sum, heat) => sum + heat, 0);

/**
 * Runs the machine for `seconds` of its own time. `hand` is where the hand holds the shaft and how fast it goes on, `load` what
 * brakes it from outside, N·m. Each step takes the middle of the step for everything, so that no energy appears or is lost.
 */
export function runMotor(
  state: MotorState,
  m: MachineNumbers,
  supply: Supply,
  seconds: number,
  { hand, load = 0 }: Readonly<{ hand?: Readonly<{ angle: number; speed: number }>; load?: number }> = {},
): void {
  const steps = Math.max(1, Math.ceil(seconds / 1e-4)),
    dt = seconds / steps,
    { currents, threads, energy } = state,
    cools = -Math.expm1(-dt / cooling),
    ohms =
      supply.kind === 'battery'
        ? (supply.inside ?? batteryOhms)
        : supply.lamps
          ? lampOhms / supply.lamps
          : Infinity,
    damping = 2 * Math.sqrt(hold * m.inertia),
    next: [number, number, number] = [0, 0, 0],
    slopes = [0, 0, 0];
  for (let step = 0; step < steps; step++) {
    const [from, before] = [state.angle, state.speed];
    let after = before,
      handTorque = 0,
      volts = 0;
    for (let round = 0; round < 4; round++) {
      const turn = 0.5 * (before + after) * dt,
        middle = from + turn / 2,
        less = Math.abs(turn) > 1e-4 ? Math.sin(turn / 2) / (turn / 2) : 1;
      let torque = 0;
      volts = 0;
      middles.forEach((at, k) => {
        // How the coil's flux grows with the angle; exact over the step.
        slopes[k] = -m.flux * Math.sin(middle - at) * less;
        const drive = supply.kind === 'battery' ? -supply.volts * Math.sin(middle - at) : 0,
          all = m.resistance + ohms;
        next[k] =
          ohms === Infinity
            ? 0
            : ((m.inductance / dt - all / 2) * currents[k] + drive - (slopes[k] * turn) / dt) /
              (m.inductance / dt + all / 2);
        const mean = 0.5 * (currents[k] + next[k]);
        torque += mean * slopes[k];
        volts += mean * drive;
      });
      const teeth = 6 * turn,
        pull =
          m.cogging * Math.sin(6 * middle) * (Math.abs(teeth) > 1e-4 ? Math.sin(teeth / 2) / (teeth / 2) : 1);
      handTorque = hand
        ? grip *
          Math.tanh(
            (hold * (hand.angle + hand.speed * (step + 0.5) * dt - middle) +
              damping * (hand.speed - 0.5 * (before + after))) /
              grip,
          )
        : 0;
      const free = before + (dt / m.inertia) * (torque + pull + handTorque),
        most = (dt / m.inertia) * (m.friction + load);
      after = Math.abs(free) > most ? free - Math.sign(free) * most : 0;
      if (round === 3) {
        const mean = 0.5 * (before + after);
        energy.hand += handTorque * mean * dt;
        energy.battery += volts * dt;
        // What it takes to stop altogether is less than it could be, so there it is what is missing.
        const braked =
          (after
            ? (m.friction + load) * Math.abs(mean)
            : (torque + pull + handTorque + (m.inertia * before) / dt) * mean) * dt;
        energy.load += (braked * load) / (m.friction + load);
        energy.friction += (braked * m.friction) / (m.friction + load);
      }
    }
    for (let k = 0; k < 3; k++) {
      const square = (0.5 * (currents[k] + next[k])) ** 2 * dt;
      energy.wire += square * (m.resistance + (supply.kind === 'battery' ? ohms : 0));
      const warm = threads[k] + (supply.kind === 'lamps' && supply.lamps ? square * ohms : 0);
      threads[k] = warm * (1 - cools);
      energy.lamps += warm * cools;
      currents[k] = next[k];
    }
    state.angle = from + 0.5 * (before + after) * dt;
    state.speed = after;
  }
}
