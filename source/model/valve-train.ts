/**
 * What opens and shuts a four-stroke's valves: the camshafts one can fit, and the valves' own motion. While its spring holds
 * a valve on its cam it does what the cam does; where the cam falls away faster than the spring can follow, it flies, lands
 * and bounces. That one lift is what the gas flows through, what the picture draws, and what strikes seat and piston. SI
 * units, angles in radians from the top where the engine fires.
 */
import { pistonAt } from './engine-crank';
import { valveLift, type Valve } from './engine-gas';
import { machines, sizesOf, type Machine, type MachineName } from './engine-machine';

const { PI, asin, max, min, sqrt } = Math,
  cycle = 4 * PI;

export const camshafts = ['mild', 'sport', 'race'] as const;
export type Camshaft = (typeof camshafts)[number];
/**
 * `mild` is the engine's own, tamer than any road single's. The others are Web Cam's grinds 389 ("stock engines") and 88a
 * ("racing engines") for a Yamaha SR500, a single of half a litre with two valves of 47 and 39 mm, by their timing cards
 * (webcamshafts.com/pages_vehicles/motorcycle/yamaha/1740.html): degrees that each valve is open by more than 1.27 mm, its
 * lift in mm, and its middle, degrees from the top between exhaust and intake. The lift goes here by the valve's head.
 */
const grinds = {
  sport: { open: 240, lift: 11.25, intake: 102, exhaust: 110 },
  race: { open: 270, lift: 12.75, intake: 102.5, exhaust: 109.5 },
} as const;
/** A valve's times and lift from such a card: its lift has here the form of a sine squared, so long that it is open as long
 * beyond those 1.27 mm. */
function ground(
  valve: Valve,
  { open, lift }: (typeof grinds)[keyof typeof grinds],
  middle: number,
  head: number,
): Valve {
  const half = (open / (1 - (2 / PI) * asin(sqrt(1.27 / lift))) / 2) * (PI / 180),
    at = (middle * PI) / 180;
  return { ...valve, opens: at - half, shuts: at + half, lift: (lift / head) * valve.head };
}
/** Of a new spring's force, what a weak one has (set). Wear takes some 10 %; this is as if one of the two springs on each
 * valve were broken. With more a petrol engine hardly gets its valves onto the piston, with less it does so at its limiter. */
const weak = 0.4;
/** The engine with this camshaft in it, and with weak valve springs if one asks for them. */
export function fitted(name: MachineName, cam: Camshaft = 'mild', weakly = false): Machine {
  const own = machines[name],
    { shut, more } = own.train.spring,
    machine = weakly
      ? { ...own, train: { ...own.train, spring: { shut: weak * shut, more: weak * more } } }
      : own;
  if (cam === 'mild') {
    return machine;
  }
  const grind = grinds[cam];
  return {
    ...machine,
    intake: ground(machine.intake, grind, 360 + grind.intake, 47),
    exhaust: ground(machine.exhaust, grind, 360 - grind.exhaust, 39),
  };
}

/** Where the valves sit, in decimetres of the small engine's head (a larger one's are as much larger): off the middle, and
 * how far a valve's face stands below its seat and its rim inside its edge. A diesel's lie flush. */
export const valveSeats = { intake: -0.26, exhaust: 0.25, face: 0.014, rim: 0.02 } as const;
/** m that a valve can open at each angle before the crown is in its way: the `gap` is the crown's at the top. */
export function valveRoom(machine: Machine, name: 'intake' | 'exhaust', flat = false) {
  const { ball } = sizesOf(machine),
    size = machine.bore / machines.small.bore / 10,
    lean = flat ? 0 : Math.abs(valveSeats[name] * size) / ball,
    stands = sqrt(1 - lean * lean),
    low = flat
      ? 0
      : (ball - valveSeats.face * size) * stands + machine.roof - ball - (machine[name].head / 2 - valveSeats.rim * size) * lean; // prettier-ignore
  return (angle: number, gap: number) => (low + gap + pistonAt(machine.crank, angle)) / stands;
}
/** The most compression at which all valves keep this far from the crown on their cams (set, after what engine builders ask
 * of a racing single's intake). Beyond it a piston needs pockets, which these have not. */
const keeps = 1e-3;
export function compressionMost(machine: Machine) {
  const { area, swept, dome } = sizesOf(machine);
  let gap = -Infinity;
  for (const name of ['intake', 'exhaust'] as const) {
    const room = valveRoom(machine, name);
    for (let angle = 1.5 * PI; angle < 2.5 * PI; angle += PI / 360) {
      gap = max(gap, valveLift(machine[name], angle) + keeps - room(angle, 0));
    }
  }
  return 1 + swept / (max(0, gap) * area + dome);
}

const train = {
  /** Of the speed of a blow, what it leaves (set; no open measurement was found). */
  bounces: 0.3,
  /** m that a cam of the small engine goes before it takes its valve along, as the timing cards say: a sine squared comes
   * to rest on its seat, where a real one still has the speed that it had there. */
  clearance: 1.2e-4,
  /** m/s: with such a blow the small engine's intake valve shuts at 3000 rpm; all others count by it. */
  lands: 0.5,
  /** How hard a cam takes up its clearance beside how its valve lands (set, by ear). */
  takesUp: 0.37,
  /** A valve's stem: m across, Pa at which its steel gives way (set), Pa of its stiffness, and m from head to guide. */
  stem: { across: 5.6e-3, gives: 7e8, stiff: 2e11, free: 0.05 },
} as const;
/** Radians by which a blow of so many joules bends the stem for good: what it can take as a spring is off first. */
function bends(energy: number, size: number) {
  const { across, gives, stiff, free } = train.stem,
    d = across * size,
    springs = (((PI * gives * d ** 3) / 32) ** 2 * free * size * (32 / (PI * d ** 4))) / stiff;
  return max(0, energy - springs) / ((gives * d ** 3) / 6);
}

/** A valve as it is now: m open and m/s, whether it is off its cam, and m that it hangs open for good, bent by the piston. */
export type ValveState = { lift: number; speed: number; flies: boolean; bent: number };
export type ValveTrain = ReturnType<typeof createValveTrain>;
/** `gap`: m between crown and rim at the top now. `flat`: the diesel's head. */
export function createValveTrain(machine: Machine, gap: () => number, start: number, flat = false) {
  const size = machine.bore / machines.small.bore,
    both = (['intake', 'exhaust'] as const).map((name) => {
      const valve = machine[name],
        long = valve.shuts - valve.opens,
        clear = train.clearance * size;
      return {
        name,
        valve,
        long,
        mass: machine.train.mass[name],
        /** m² of the head that the gas pushes on. */
        head: (PI * valve.head ** 2) / 4,
        room: valveRoom(machine, name, flat),
        /** m a radian as the cam takes up or leaves its clearance. */
        ramp: (2 * sqrt(clear * (valve.lift - clear)) * PI) / long,
        state: { lift: valveLift(valve, start), speed: 0, flies: false, bent: 0 } as ValveState,
      };
    }),
    { shut, more } = machine.train.spring,
    [intake, exhaust] = [both[0]!.state, both[1]!.state];
  const seen = {
    /** How hard valves struck in the last step, 1 as `lands` says. */
    blow: 0,
    /** A valve has been off its cam by more than its clearance since this was last set back. */
    floats: false,
  };
  const strikes = (speed: number, share = 1) => {
    seen.blow += (share * size * max(0, speed)) / train.lands;
  };

  /** On to `angle`, by `turn` radians in so many seconds. `pushes`: Pa by which the gas in its pipe is above the cylinder's. */
  function move(one: (typeof both)[number], angle: number, turn: number, seconds: number, pushes: number) {
    const { valve, state, mass, long, room } = one,
      rate = turn / seconds,
      cam = valveLift(valve, angle),
      // Where on its cam, a whole lift being one turn of it.
      place = cam > 0 ? (2 * PI * ((((angle - valve.opens) % cycle) + cycle) % cycle)) / long : 0,
      rides = cam > state.bent,
      floor = rides ? cam : state.bent,
      fast = rides ? ((valve.lift * PI) / long) * Math.sin(place) * rate : 0,
      holds = (lift: number) => shut + more * lift - pushes * one.head;
    if (!state.flies) {
      const needs = rides ? 2 * valve.lift * (PI / long) ** 2 * Math.cos(place) * rate * rate : 0;
      if (mass * needs + holds(floor) >= 0) {
        const open = state.lift > state.bent;
        if (open !== rides) {
          strikes(one.ramp * rate, open ? 1 : train.takesUp);
        }
        state.lift = floor;
        state.speed = fast;
        return;
      }
      state.flies = true;
    }
    const falls = holds(state.lift) / mass;
    state.lift += (state.speed - 0.5 * falls * seconds) * seconds;
    state.speed -= falls * seconds;
    const most = room(angle, gap());
    if (state.lift > most) {
      const crown = (most - room(angle - turn, gap())) / seconds,
        met = state.speed - crown;
      state.lift = most;
      if (met > 0) {
        strikes(met);
        state.speed = crown - train.bounces * met;
        // Bent, its head lies askew: on one side on its seat, on the other open. It hangs no lower than the piston comes.
        state.bent = min(
          max(0, room(0, gap())),
          state.bent + (bends(0.5 * mass * met * met, size) * valve.head) / 2,
        );
      }
    }
    seen.floats ||= state.lift - floor > train.clearance * size;
    if (state.lift <= floor) {
      const met = fast - state.speed;
      strikes(met);
      state.lift = floor;
      state.speed = fast + train.bounces * met;
      // What would be back within this step lies still.
      if (2 * train.bounces * met < falls * seconds) {
        state.flies = false;
      }
    }
  }
  return {
    intake,
    exhaust,
    seen,
    /** Some valve is open beyond what it hangs. */
    get open() {
      return intake.lift > intake.bent || exhaust.lift > exhaust.bent;
    },
    step(
      angle: number,
      turn: number,
      seconds: number,
      pushes: Readonly<{ intake: number; exhaust: number }>,
    ) {
      seen.blow = 0;
      move(both[0]!, angle, turn, seconds, pushes.intake);
      move(both[1]!, angle, turn, seconds, pushes.exhaust);
    },
    repair() {
      intake.bent = exhaust.bent = 0;
    },
    save: () => ({ intake: { ...intake }, exhaust: { ...exhaust } }),
    load(saved: Readonly<{ intake: ValveState; exhaust: ValveState }>) {
      Object.assign(intake, saved.intake);
      Object.assign(exhaust, saved.exhaust);
    },
  };
}
export type ValvesSaved = ReturnType<ValveTrain['save']>;
