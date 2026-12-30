/**
 * A carburettor with one throat. The air that the engine draws speeds up in the narrow throat, and what its pressure falls
 * by there lifts petrol out of the bowl through the main jet. Behind an all but shut throttle the pipe's vacuum draws the
 * idle jet instead; opening the throttle works a pump; the choke shuts the way in, so that all jets are drawn harder. A
 * part of the petrol wets the pipe's wall and comes later (Aquino 1981). What mixture the engine gets follows from all that.
 * Lengths in m, kg, s, Pa.
 */
import { throttleShare } from './petrol-engine';

const { PI, sqrt, max, min, exp } = Math;
const round = (wide: number) => (PI * wide ** 2) / 4;
export const carburettor = {
  /** m across: the throat, and the bore before it that the choke shuts, down to such a share. */
  throat: 0.025,
  bore: 0.032,
  chokeLeaks: 0.25,
  /** m across the jets, and what of a jet's opening flows. The sizes here are set so that the mixture comes out near
   * the best for power. */
  main: 1.62e-3,
  idle: 0.522e-3,
  flows: { air: 0.85, jet: 0.7 },
  /** Of the pipe's vacuum, what is left at the idle jet once air is let in behind it (set). */
  idleDrawn: 0.1,
  /** The shut choke also starves the air let in behind the idle jet: this much times the vacuum more is left (set). */
  starves: 2,
  /** Of the petrol in the pipe, the share whose vapour burns while all is cold: its light parts (set). */
  volatile: 0.55,
  /** The transfer holes: the plate's edge uncovers one after the other until the throttle is this far open (set). */
  uncovered: 0.18,
  /** The idle circuit is fed behind the main jet: of what that draws, this share is missing at the idle jet (set). */
  shares: 0.5,
  /** The bowl: m² of petrol, its height when full and how far the nozzle's mouth is above that; the needle valve shuts
   * over the last `valve` m and lets at most `fills` kg/s in. */
  bowl: { area: 1.1e-3, full: 0.034, lip: 0.008, valve: 0.002, fills: 3e-3 },
  /** kg that a whole stroke of the throttle squirts, and s in which it does. */
  pump: { holds: 1.2e-4, takes: 0.12 },
  /** Share of the petrol that wets the wall and s in which it dries there, on a warm and on a cold pipe (set after Aquino). */
  wall: { warm: { share: 0.35, dries: 0.3 }, cold: { share: 0.6, dries: 1 } },
  /** The most kg of petrol that stays on the wall, and as mist by the pipe's gas; the rest runs off (set). */
  holds: { wall: 2e-3, mist: 0.2 },
  petrol: 740,
  air: { density: 1.15, burns: 14.7 },
} as const;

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

export type Carburettor = ReturnType<typeof createCarburettor>;
export function createCarburettor() {
  const { bowl, flows, petrol, air, wall } = carburettor,
    throat = flows.air * round(carburettor.throat),
    bore = flows.air * round(carburettor.bore),
    jet = (wide: number, drawn: number) => flows.jet * round(wide) * sqrt(2 * petrol * max(0, drawn)),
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
  return {
    state,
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
      const way = bore * (1 - hands.choke * (1 - carburettor.chokeLeaks)),
        falls = (through: number) => (state.air / through) ** 2 / (2 * air.density),
        choked = min(5e4, falls(way) - falls(bore)),
        // The bowl breathes from before the choke, so what that keeps back draws the jets too.
        drawn = min(6e4, falls(throat) + choked),
        lifts = petrol * 9.81 * (bowl.full + bowl.lip - state.level),
        // The jets sit just over the bowl's floor.
        wets = min(1, max(0, state.level) / 0.003),
        moved = throttle === undefined ? 0 : hands.throttle - throttle;
      throttle = hands.throttle;
      state.drawn = drawn;
      state.main = wets * jet(carburettor.main, drawn - lifts);
      const slow =
        wets *
        min(1, throttleShare(hands.throttle) / throttleShare(carburettor.uncovered)) *
        jet(
          carburettor.idle,
          carburettor.idleDrawn * (1 + carburettor.starves * hands.choke) * max(0, 1.013e5 - behind) +
            choked -
            lifts,
        );
      state.idle = max(0, slow - carburettor.shares * state.main);
      state.squirts = hands.pump ? min(carburettor.pump.holds, max(0, state.squirts + max(0, moved) * carburettor.pump.holds)) : 0; // prettier-ignore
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
      state.film = min(carburettor.holds.wall, state.film);
      state.mist = min(carburettor.holds.mist * holds, state.mist);
      const burning = carburettor.volatile + hands.warmth * (1 - carburettor.volatile);
      return (burning * state.mist * air.burns) / (holds - state.mist);
    },
  };
}
