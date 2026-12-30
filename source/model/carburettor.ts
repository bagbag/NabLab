/**
 * A carburettor with one throat. The air that the engine draws speeds up in the narrow throat, and what its pressure falls
 * by there lifts petrol out of the bowl through the main jet. Behind an all but shut throttle the pipe's vacuum draws the
 * idle jet instead; opening the throttle works a pump; the choke shuts the way in, so that all jets are drawn harder. A
 * part of the petrol wets the pipe's wall and comes later (Aquino 1981). Both jets give into a passage that also lets air
 * in through a hole, and what comes out of it is the froth of both: the pressure in each passage is the one at which as
 * much leaves as comes. What mixture the engine gets follows from the holes' sizes. Lengths in m, kg, s, Pa.
 */
import type { Machine } from './engine-machine';
import { gasLine } from './gas-line';

const { PI, sqrt, max, min, exp } = Math;
const round = (wide: number) => (PI * wide ** 2) / 4;
export const carburettor = {
  /** m across: the throat, and the bore before it that the choke shuts, down to such a share. */
  throat: 0.025,
  bore: 0.032,
  chokeLeaks: 0.25,
  /** How far the shut choke holds the throttle open by its cam: without that air it would have nothing to hold back. */
  cam: 0.15,
  /** m across the holes of both ways (set, so that the mixture comes out near the best for power): the jet, the hole that
   * lets air in, and what the froth leaves by. The idle way leaves behind the throttle's plate, and by transfer holes
   * that the plate's edge passes one after the other until the throttle is `passed` open: before it they let air in. */
  main: { jet: 1.07e-3, air: 1.82e-3, out: 3.6e-3 },
  idle: { jet: 0.36e-3, air: 0.95e-3, out: 0.22e-3, holes: 1.3e-3, passed: 0.235 },
  /** What of a hole's opening flows, and m of petrol that a jet has to set moving. */
  flows: { air: 0.85, jet: 0.7 },
  column: 0.03,
  /** Of the petrol in the pipe, the share whose vapour burns while all is cold: its light parts (set). */
  volatile: 0.4,
  /** The bowl: m² of petrol, its height when full and how far the nozzle's mouth is above that; the needle valve shuts
   * over the last `valve` m and lets at most `fills` kg/s in. */
  bowl: { area: 1.1e-3, full: 0.034, lip: 0.008, valve: 0.002, fills: 3e-3 },
  /** kg that a whole stroke of the throttle squirts, and s in which it does. */
  pump: { holds: 1.2e-4, takes: 0.12 },
  /** Share of the petrol that wets the wall and s in which it dries there, on a warm and on a cold pipe (set after Aquino). */
  wall: { warm: { share: 0.55, dries: 0.5 }, cold: { share: 0.6, dries: 1 } },
  /** The most kg of petrol that stays on the wall, the rest runs off; and as mist by the pipe's gas, the rest falls on
   * the wall (set). */
  holds: { wall: 2e-3, mist: 0.4 },
  petrol: 740,
  air: { density: 1.15, burns: 14.7 },
} as const;

/** What the throttle stands at where one lets go of it. */
export const rests = ({ screw, choke }: Readonly<{ screw: number; choke: number }>) =>
  screw + carburettor.cam * choke;

export type CarburettorHands = Readonly<{
  throttle: number;
  /** 0 open to 1 shut. */
  choke: number;
  /** The petrol tap is open; the pump works. */
  tap: boolean;
  pump: boolean;
  /** Of the pipe, 0 cold to 1 warm. */
  warmth: number;
}>;

/**
 * Pa in a passage into which `petrol` kg/s come and air at `outer` through `holes` m², and out of which the froth of both
 * goes through `leaves` m² to where it is `inner`.
 */
export function frothing(petrol: number, holes: number, outer: number, leaves: number, inner: number) {
  if (outer <= inner) {
    return outer;
  }
  let [low, high] = [inner, outer];
  for (let k = 0; k < 14; k++) {
    const mid = (low + high) / 2,
      air = holes * sqrt(2 * carburettor.air.density * (outer - mid)),
      room = petrol / carburettor.petrol + air / carburettor.air.density;
    if ((petrol + air) * room > 2 * leaves ** 2 * (mid - inner)) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return (low + high) / 2;
}

export type Carburettor = ReturnType<typeof createCarburettor>;
/** `grown`: how wide it is by these sizes, `jet`: its main jet once more; what it holds and lets through goes with the area. */
export function createCarburettor({ grown, jet: larger }: Machine['carburettor'] = { grown: 1, jet: 1 }) {
  const { flows, petrol, air, wall } = carburettor,
    more = grown ** 2,
    wider = <T extends Record<string, number>>(holes: T, ...but: readonly (keyof T)[]) =>
      Object.fromEntries(
        Object.entries(holes).map(([name, wide]) => [name, but.includes(name) ? wide : grown * wide]),
      ) as Record<keyof T, number>,
    main = wider({ ...carburettor.main, jet: larger * carburettor.main.jet }),
    idle = wider(carburettor.idle, 'passed'),
    bowl = {
      ...carburettor.bowl,
      area: more * carburettor.bowl.area,
      fills: more * carburettor.bowl.fills,
    },
    pumps = more * carburettor.pump.holds,
    hole = (wide: number) => flows.jet * round(wide),
    throat = flows.air * round(grown * carburettor.throat),
    bore = flows.air * round(grown * carburettor.bore),
    state = {
      /** m of petrol in the bowl; kg on the wall; kg as vapour and mist in the pipe; kg the pump has still to give. */
      level: bowl.full as number,
      film: 0,
      mist: 0,
      squirts: 0,
      /** Now: kg/s of air in the throat, Pa below the air's there, kg/s through the main jet, the idle jet and the pump. */
      air: 0,
      drawn: 0,
      main: 0,
      idle: 0,
      pumped: 0,
    };
  let throttle: number | undefined;
  const way = (choke: number) =>
    bore * (carburettor.chokeLeaks + (1 - carburettor.chokeLeaks) * (1 - choke) ** 2);
  /** kg/s through a jet some s later, `falls` Pa across it: its petrol has to be set moving, and to be stopped. */
  function runs(kg: number, wide: number, falls: number, seconds: number) {
    const speed = kg / petrol / round(wide),
      by = seconds / carburettor.column;
    return (
      petrol *
      round(wide) *
      max(0, (speed + (by * falls) / petrol) / (1 + (by * speed) / (2 * flows.jet ** 2)))
    );
  }
  return {
    state,
    /** What is open of a throttle's m² with the choke before it. */
    passes: (gate: number, choke: number) => 1 / sqrt(1 / gate ** 2 + 1 / way(choke) ** 2 - 1 / bore ** 2),
    /**
     * On by some s. `came`: kg/s of air past the throttle; `behind`: Pa in the pipe; `holds`: kg of gas in it; `gone`: kg/s
     * out of it into the cylinder. Gives the pipe's mixture: petrol by what its air can burn.
     */
    step(
      seconds: number,
      came: number,
      behind: number,
      holds: number,
      gone: number,
      hands: CarburettorHands,
    ) {
      // The air's own weight evens it out over a moment.
      state.air += (came - state.air) * (1 - exp(-seconds / 4e-4));
      const falls = (through: number) => (state.air / through) ** 2 / (2 * air.density),
        // The bowl breathes from before the choke, so what that keeps back draws the jets too.
        choked = min(5e4, falls(way(hands.choke)) - falls(bore)),
        drawn = min(6e4, falls(throat) + choked),
        within = gasLine.air - choked,
        lifts = petrol * 9.81 * (bowl.full + bowl.lip - state.level),
        // The jets sit just over the bowl's floor.
        wets = min(1, max(0, state.level) / 0.003),
        moved = throttle === undefined ? 0 : hands.throttle - throttle,
        passed = min(1, hands.throttle / idle.passed);
      throttle = hands.throttle;
      state.drawn = drawn;
      const well = frothing(state.main, hole(main.air), within, hole(main.out), gasLine.air - drawn),
        slow = frothing(
          state.idle,
          hole(idle.air) + (1 - passed) * hole(idle.holes),
          within,
          hole(idle.out) + passed * hole(idle.holes),
          behind,
        );
      state.main = wets * runs(state.main, main.jet, gasLine.air - well - lifts, seconds);
      // The idle jet is fed out of the main jet's well.
      state.idle = wets * runs(state.idle, idle.jet, min(gasLine.air, well) - slow - lifts, seconds);
      state.squirts = hands.pump ? min(pumps, max(0, state.squirts + max(0, moved) * pumps)) : 0; // prettier-ignore
      state.pumped = (wets * state.squirts * (1 - exp(-seconds / carburettor.pump.takes))) / seconds;
      state.squirts -= state.pumped * seconds;
      const gives = state.main + state.idle + state.pumped,
        fills = hands.tap ? bowl.fills * min(1, max(0, (bowl.full - state.level) / bowl.valve)) : 0;
      state.level = max(0, state.level + ((fills - gives) * seconds) / petrol / bowl.area);
      const on = (name: 'share' | 'dries') =>
          wall.cold[name] + hands.warmth * (wall.warm[name] - wall.cold[name]),
        dries = state.film * (1 - exp(-seconds / on('dries')));
      state.film += on('share') * gives * seconds - dries;
      state.mist += (1 - on('share')) * gives * seconds + dries;
      state.mist -= min(state.mist, (state.mist * gone * seconds) / holds);
      const rains = max(0, state.mist - carburettor.holds.mist * holds);
      state.mist -= rains;
      state.film = min(more * carburettor.holds.wall, state.film + rains);
      const burning = carburettor.volatile + hands.warmth * (1 - carburettor.volatile);
      return (burning * state.mist * air.burns) / (holds - state.mist);
    },
  };
}
