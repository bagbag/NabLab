/**
 * The petrol engine's two injectors. A port injector sprays onto the back of the intake valve in step with the gas that
 * goes in: a part wets the wall and comes later, and a cold pipe evaporates only its light parts (`model/wall-film.ts`). A direct injector sprays into the
 * cylinder: its drops evaporate in the charge and take their heat from it, what reaches the piston or the liner dries
 * there on their heat, and only what has evaporated and mixed by the spark burns. kg, m, s, K, Pa; the crank's angle in
 * radians from the top where it fires, 4 pi a cycle.
 */
import { jetOf } from './engine-gas';
import { sizesOf, type Machine } from './engine-machine';
import { evaporates, wetsWall } from './wall-film';

const { PI, min, max, exp, log, cos, sin, sqrt } = Math,
  /** Kg of air that burn a kg of petrol. */
  burns = 14.7;

/** Set, after Aquino's shares for a port injector that sprays on the warm back of the valve. */
export const portInjection = {
  warm: { share: 0.25, dries: 0.3 },
  cold: { share: 0.4, dries: 1 },
} as const;

/** What a controller sets for an injector: the mixture it shall give, and how warm the engine is, 0 cold to 1. */
export type Metered = Readonly<{ asked: number; warmth: number }>;
export type PortInjection = ReturnType<typeof createPortInjection>;
export function createPortInjection(machine: Machine, set: () => Metered) {
  const larger = sizesOf(machine).swept / 5e-4,
    state = {
      /** kg on the wall, and as vapour and mist in the pipe. */
      film: 0,
      mist: 0,
      /** kg of gas that has flowed back out of the cylinder and will go in again with its petrol. */
      back: 0,
      /** kg/s out of the nozzle now. */
      flow: 0,
    };
  return {
    state,
    /** Share of what comes into the cylinder that stays liquid. */
    wasted: () => 1 - evaporates(set().warmth),
    /** On by some s, the pipe holding `holds` kg of gas of which `gone` kg/s go on. `back`: the mixture of what comes back
     * instead. Gives the pipe's mixture. */
    step(seconds: number, holds: number, gone: number, back?: number) {
      const { asked, warmth } = set(),
        goes = gone * seconds,
        fresh = max(0, goes - state.back);
      state.back = max(0, state.back - goes);
      // Set: the controller gives more to a cold engine, so that what evaporates is what was asked.
      const gives = asked / evaporates(warmth);
      state.flow = (fresh * gives) / (gives + burns) / seconds;
      wetsWall(
        state,
        portInjection,
        seconds,
        state.flow,
        gone,
        holds,
        warmth,
        larger,
        back && back / burns / evaporates(warmth),
      );
      return (evaporates(warmth) * state.mist * burns) / (holds - state.mist);
    },
  };
}

export const directInjection = {
  /** Degrees before the top where it fires, and bar in the rail, to begin with. */
  start: 280,
  pressure: 150,
  /** Radians below the flat of the head at which the nozzle, at the rim on the intake's side, sprays across the bore. */
  tilt: (25 * PI) / 180,
  /** What of the holes' opening flows. */
  flows: 0.7,
  /** Petrol as one stuff (set): kg/m³, K at which it boils at 1 bar, J/kg that evaporating takes, kg/mol, and K at which
   * it leaves the nozzle. */
  liquid: { density: 740, boils: 370, latent: 3.5e5, molar: 0.105, heat: 320 },
  /** m across a drop (by its surface) at 150 bar; how many times faster it evaporates flying than at rest (set). */
  drop: 15e-6,
  flies: 2.5,
  /** Of the liquid that meets metal, what stays on it (set: the rest bounces off and flies on). */
  sticks: 0.5,
  /** s in which the film on piston and liner dries, warm and cold (set). */
  dries: { warm: 4e-3, cold: 60e-3 },
  /** Degrees of the crank in which what has evaporated mixes into the air; the turbulence goes with the speed (set). */
  mixes: 40,
  /** Set: how much more the controller gives a wholly cold engine. */
  cold: 0.2,
  /** Set: the share by which the dose must fall short of the air for a second pulse. */
  short: 0.05,
  /** Parcels that one injection is cut into. */
  cuts: 12,
} as const;

/** m²/s by which the square of a drop's width shrinks in gas of this heat and pressure: the drop takes the heat at which
 * what the gas gives it is what its vapour carries off (Spalding, Godsave). */
export function shrinks(heat: number, pressure: number) {
  const { liquid, flies } = directInjection,
    carries = (drop: number) => {
      const share = min(
        0.99,
        exp(((liquid.latent * liquid.molar) / 8.314) * (1 / liquid.boils - 1 / drop)) / (pressure / 1e5),
      );
      return (share * liquid.molar) / ((1 - share) * 0.029);
    };
  let [low, high] = [200, max(201, heat)];
  for (let k = 0; k < 12; k++) {
    const mid = (low + high) / 2;
    if (carries(mid) > (1050 * (heat - mid)) / liquid.latent) {
      high = mid;
    } else {
      low = mid;
    }
  }
  return (8 * 1.1e-5 * (heat / 300) ** 0.75 * log(1 + carries(low)) * flies) / liquid.density;
}

type Parcel = {
  /** kg that left the nozzle, of them evaporated, and what of the rest is still in flight (not on metal). */
  kg: number;
  vapor: number;
  flies: number;
  /** The drops' surface by what it was: 1 whole, 0 gone. */
  drop: number;
  age: number;
  hit: boolean;
};
export type DirectSettings = Metered &
  Readonly<{
    /** Degrees before the top where the injection begins, and bar in the rail. */
    start: number;
    pressure: number;
  }>;
export type DirectSaved = Readonly<{ set: DirectSettings; state: DirectState }>;
type DirectState = {
  parcels: Parcel[];
  /** kg that the injector gives this cycle, and of them what has still to come. */
  dose: number;
  left: number;
  /** kg/s out of the nozzle now, and kg on piston and liner. */
  flow: number;
  film: number;
  /** kg that have left the nozzle since the injection began; 0 once the exhaust has opened. */
  sprayed: number;
  /** kg of petrol's vapour in the cylinder, and of it what has not mixed yet; what a back flow has pushed into the pipe
   * and will draw in again. */
  vapor: number;
  unmixed: number;
  back: number;
  /** s that a drop flying now takes to evaporate, and m that the spray flies in that time. */
  life: number;
  reach: number;
};

export type DirectInjection = ReturnType<typeof createDirectInjection>;
export function createDirectInjection(machine: Machine, set: () => DirectSettings) {
  const { holes, across } = machine.direct,
    { liquid, tilt } = directInjection,
    state: DirectState = { parcels: [], dose: 0, left: 0, flow: 0, film: 0, sprayed: 0, vapor: 0, unmixed: 0, back: 0, life: 0, reach: 0 }; // prettier-ignore
  /** The kg of petrol for so much air. */
  const doses = (takes: number) => {
    const { asked, warmth } = set();
    return ((asked * takes) / burns) * (1 + directInjection.cold * (1 - warmth));
  };
  return {
    state,
    set,
    /** Radians of the crank, in -pi to 3 pi, where the injection begins. */
    at: () => ((set().start < 180 ? -set().start : 720 - set().start) * PI) / 180,
    /** `takes`: the kg of air that the cylinder is about to hold. */
    begin(takes: number) {
      state.dose = state.left = doses(takes);
      state.sprayed = 0;
    },
    /** The intake has shut on `holds` kg of air: where the dose is short of it, a second pulse makes it up. */
    tops(holds: number) {
      const more = doses(holds) - state.dose;
      if (more > directInjection.short * state.dose) {
        state.dose += more;
        state.left += more;
      }
    },
    /**
     * On by some s. `gas`: the cylinder's K, Pa and kg/m³; `depth`: m of the crown below the nozzle; `speed`: rpm.
     * Gives the kg that have evaporated in the charge, and from the metal.
     */
    step(
      seconds: number,
      gas: { heat: number; pressure: number; density: number },
      depth: number,
      speed: number,
    ) {
      const { pressure, warmth } = set(),
        drop = max(1e6, pressure * 1e5 - gas.pressure);
      state.flow = 0;
      if (state.left > 0) {
        const rate = (holes * directInjection.flows * PI * across ** 2 * sqrt(2 * liquid.density * drop)) / 4,
          kg = min(state.left, rate * seconds),
          last = state.parcels.at(-1);
        state.left -= kg;
        state.sprayed += kg;
        state.flow = kg / seconds;
        if (last && last.kg < state.dose / directInjection.cuts) {
          last.flies += kg;
          last.kg += kg;
        } else {
          state.parcels.push({ kg, vapor: 0, flies: kg, drop: 1, age: 0, hit: false });
        }
      }
      let drops = 0;
      state.life = state.reach = 0;
      if (state.parcels.length) {
        const { reach } = jetOf(across, drop, gas.density, liquid.density),
          wide = directInjection.drop * (pressure / 150) ** -0.4,
          shrunk = (shrinks(gas.heat, gas.pressure) * seconds) / (wide * wide);
        state.life = seconds / shrunk;
        state.reach = reach(state.life);
        for (const one of state.parcels) {
          one.age += seconds;
          const was = one.drop;
          one.drop = max(0, was - shrunk);
          // Of what still flies, the share that this step takes off its drops.
          const boiled = was > 0 ? one.flies * (1 - (one.drop / was) ** 1.5) : 0;
          one.flies -= boiled;
          one.vapor += boiled;
          drops += boiled;
          const far = reach(one.age);
          if (!one.hit && (far * sin(tilt) >= depth || far * cos(tilt) >= machine.bore)) {
            one.hit = true;
            state.film += directInjection.sticks * one.flies;
            one.flies *= 1 - directInjection.sticks;
          }
        }
      }
      const { warm, cold } = directInjection.dries,
        film = state.film * (1 - exp(-seconds / (cold + warmth * (warm - cold))));
      state.film -= film;
      state.vapor += drops + film;
      state.unmixed = (state.unmixed + drops + film) * exp((-seconds * 6 * speed) / directInjection.mixes);
      return { drops, film };
    },
    /** This share of the cylinder's vapour is gone: burnt, or out with the gas, `back` into the intake's pipe. */
    leaves(share: number, back: boolean) {
      state.back += back ? share * state.vapor : 0;
      state.vapor *= 1 - share;
      state.unmixed *= 1 - share;
    },
    /** What had gone back comes in again. */
    returns() {
      state.vapor += state.back;
      state.back = 0;
    },
    /** The exhaust opens: what is still liquid goes out with the gas. */
    clear() {
      Object.assign(state, { parcels: [], left: 0, flow: 0, film: 0, sprayed: 0 });
    },
    save: (): DirectSaved => ({ set: set(), state: structuredClone(state) }),
    load(saved: DirectSaved) {
      Object.assign(state, structuredClone(saved.state));
    },
  };
}
