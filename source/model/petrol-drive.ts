/**
 * "Drive": the bench's brake acts on the engine as a light vehicle would. Behind the crank a dry clutch, a gearbox with a
 * soft hub that keeps the single cylinder's pulses off it, a tyre that holds only so much, and the vehicle on a road that
 * goes up and down. Only drawn or left out: no losses in gears and chain, the wheels have no inertia of their own, a
 * spinning tyre holds as much as a gripping one, and the crank never turns backward (the clutch slips instead).
 *
 * Metres, seconds, kg, N m; the road's grade is its rise by its length along the flat. `model/petrol-run.ts` steps the crank
 * and hands it over after every step.
 */
import type { PetrolState } from './petrol-run';

export type PetrolDriveSettings = Readonly<{
  /** kg with the driver. */
  mass: number;
  /** kg m² of crank and flywheel. */
  flywheel: number;
  /** 0 neutral, else 1 to 5. Read only where `gearOwn`; else the gearbox shifts itself. */
  gear: number;
  gearOwn: boolean;
  /** The pedal, 0 let go to 1 down. Read only where `clutchOwn`; else the clutch works by the engine's speed. */
  clutch: number;
  clutchOwn: boolean;
  /** The road brake, 0 to 1. */
  brake: number;
  /** Per cent that the whole road is tipped, beside what it does itself. */
  hill: number;
  /** Which of `petrolRoads`. */
  road: number;
  /** 0 none, else of `petrolDriveTasks`. A task sets road, hill and mass itself. */
  task: number;
  /** A diesel is on the crank: its gearbox shifts at lower speeds and its fuel is heavier. */
  diesel: boolean;
}>;
export const petrolDriveSettings: PetrolDriveSettings = {
  mass: 400,
  flywheel: 0.2,
  gear: 1,
  gearOwn: false,
  clutch: 0,
  clutchOwn: false,
  brake: 0,
  hill: 0,
  road: 0,
  task: 0,
  diesel: false,
};

/** The gearbox's ratios and the final drive. Top speed falls near the engine's best power (some 4500 turns a minute) in
 * fifth; first climbs any hill here and reaches 30 km/h; each step up is a little smaller than the one before. */
export const petrolGears = { ratios: [4.5, 2.875, 2, 1.5, 1.15], final: 4 } as const;
export const petrolVehicle = {
  /** Of the tyre, m; its grip, and the share of the weight on the driven wheel. */
  wheel: 0.27,
  grip: 0.9,
  driven: 0.6,
  /** Drag area, m², rolling resistance by weight, air in kg/m³. */
  drag: 0.7,
  rolls: 0.015,
  air: 1.2,
  /** N m that the clutch holds when let go, and that the stopped engine holds against turning forward. */
  clutch: 70,
  holds: 12,
  /** The soft hub: N m a radian and N m s a radian, and the kg m² of the clutch's disc and the gears. */
  spring: 150,
  damper: 3,
  disc: 0.005,
  /** g in a litre of petrol and of diesel fuel. */
  petrol: 745,
  diesel: 830,
  /** The automatic gearbox's turns a minute: up above the first and the throttle's share of the second, down below the
      third and the throttle's squared share of the fourth. */
  shifts: { petrol: [2300, 2900, 1200, 1600], diesel: [1800, 2000, 1000, 1100] },
} as const;

/** Where a stretch of road begins, m, and its grade from there on. Before 0 the first one goes on. */
export const petrolRoads: readonly (readonly (readonly [number, number])[])[] = [
  [[0, 0]],
  [[0, 0.12]],
  [
    [0, 0],
    [500, 0.04],
    [1000, 0],
    [1500, -0.05],
    [2000, 0],
    [2600, 0.06],
    [3100, -0.03],
    [3800, 0],
    [4300, 0.02],
    [4700, 0],
  ],
];
export const petrolGrade = (road: number, at: number) =>
  (petrolRoads[road] ?? petrolRoads[0]!).findLast(([from]) => from <= Math.max(0, at))![1];

export const petrolDriveTasks = [
  { task: 0, name: 'Free drive', unit: '', road: undefined, begins: {} },
  { task: 1, name: '0 to 80 km/h', unit: 's', road: 0, begins: { gearOwn: true, gear: 1, brake: 0 } },
  { task: 2, name: 'Hill start', unit: 'cm back', road: 1, begins: { clutchOwn: true, clutch: 1, gearOwn: true, gear: 1, brake: 1 } }, // prettier-ignore
  { task: 3, name: '5 km on little fuel', unit: 'L/100 km', road: 2, begins: { brake: 0 } },
] as const;
/** Each is won at this or better. */
export const petrolDriveGoals = {
  sprint: { to: 80 / 3.6, within: 16 },
  /** Metres up, and the most it may roll back on the way. */
  hill: { up: 5, back: 0.3 },
  economy: { length: 5000, within: 420, most: 3 },
} as const;
export type PetrolDriveTaskState = Readonly<{
  task: number;
  line: string;
  share: number;
  score: number | undefined;
  won: boolean;
}>;

export type PetrolDriveReading = Readonly<{
  time: number;
  kmh: number;
  gear: number;
  shifting: boolean;
  clutch: Readonly<{
    /** N m it can hold now, the turns a minute it slips by, kJ it has taken in all and °C of its plate. */
    holds: number;
    slip: number;
    heat: number;
    temperature: number;
  }>;
  /** N at the driven wheel, and whether it spins. */
  force: number;
  spins: boolean;
  distance: number;
  height: number;
  grade: number;
  /** Litres per 100 km: now (none when nearly standing) and since the start (none before 100 m). */
  now: number | undefined;
  mean: number | undefined;
  litres: number;
}>;

/** J since the start: what the crank got from the engine, and where it went. What is stored is in `stored`. */
export type PetrolEnergy = Readonly<{
  engine: number;
  drag: number;
  rolling: number;
  brake: number;
  clutch: number;
  damper: number;
  tyre: number;
  shifts: number;
  /** By the stopped engine's own resistance. */
  held: number;
  height: number;
  stored: number;
}>;

const { PI, min, max, sqrt, abs, ceil } = Math,
  g = 9.81,
  /** rad/s under which a stopped engine counts as standing: it is not stepped by its angle there. */
  floor = 5,
  clamp = (value: number, from: number, to: number) => max(from, min(to, value));

export type PetrolDrive = ReturnType<typeof createPetrolDrive>;
export function createPetrolDrive(first: PetrolDriveSettings = petrolDriveSettings) {
  let settings = first,
    /** m/s and m along the road, m up, rad/s of crank and of disc, radians the hub is wound. */
    v = 0,
    x = 0,
    high = 0,
    crank = 0,
    disc = 0,
    wound = 0,
    gear = 1,
    /** Seconds of the shift that are left, and since the last one. */
    shift = 0,
    since = 1,
    time = 0,
    fuel = 0,
    now: number | undefined,
    force = 0,
    spins = false,
    holds = 0,
    heat = 0,
    temperature = 20,
    /** rad/s by which the crank is faster than the disc. */
    slipping = 0;
  const ledger = { engine: 0, drag: 0, rolling: 0, brake: 0, clutch: 0, damper: 0, tyre: 0, shifts: 0, held: 0, height: 0 }; // prettier-ignore

  let score: number | undefined,
    won = false,
    line = '',
    share = 0,
    /** Of the measurement under way: seconds, where it began, the furthest back, g of fuel then. */
    run: { from: number; time: number; back: number; fuel: number } | undefined;

  const density = () => (settings.diesel ? petrolVehicle.diesel : petrolVehicle.petrol),
    mass = () => (settings.task ? petrolDriveSettings.mass : settings.mass),
    road = () => petrolDriveTasks[settings.task]?.road ?? settings.road,
    grade = () => petrolGrade(road(), x) + (settings.task ? 0 : settings.hill / 100),
    overall = (which: number) => (which ? petrolGears.ratios[which - 1]! * petrolGears.final : 0),
    rpmIn = (which: number) => ((v / petrolVehicle.wheel) * overall(which) * 30) / PI;

  /** The gear that the automatic gearbox wants, one step from the one in. */
  function wanted(throttle: number) {
    if (settings.gearOwn) {
      return clamp(Math.round(settings.gear), 0, petrolGears.ratios.length);
    }
    if (!gear) {
      return 1;
    }
    if (since < 0.8) {
      return gear;
    }
    const [up, upMore, down, downMore] = petrolVehicle.shifts[settings.diesel ? 'diesel' : 'petrol'];
    if (gear < petrolGears.ratios.length && rpmIn(gear) > up + upMore * throttle) {
      return gear + 1;
    }
    return gear > 1 && rpmIn(gear) < down + downMore * throttle ** 2 ? gear - 1 : gear;
  }

  function change(to: number) {
    const next = (v / petrolVehicle.wheel) * overall(to),
      /** A synchroniser brings the disc to the new gear; the hub unwinds. */
      was = to ? disc : next;
    ledger.shifts +=
      (petrolVehicle.disc * (was ** 2 - next ** 2)) / 2 + (petrolVehicle.spring * wound ** 2) / 2;
    if (to) {
      disc = next;
    }
    wound = 0;
    gear = to;
    shift = 0.25;
    since = 0;
  }

  /** The tasks watch the drive. */
  function watch(seconds: number, state: PetrolState) {
    const { task, brake } = settings,
      { sprint, hill, economy } = petrolDriveGoals,
      standing = abs(v) < 0.05;
    if (task === 1) {
      if (!settings.gearOwn) {
        run = undefined;
        line = 'Take the gears into your own hand.';
      } else if (standing) {
        run = { from: x, time: 0, back: 0, fuel };
        share = 0;
        line ||= `Stand, then reach 80 km/h within ${sprint.within} s.`;
      } else if (run) {
        run.time += seconds;
        share = clamp(v / sprint.to, 0, 1);
        line = `${run.time.toFixed(1)} s`;
        if (v >= sprint.to) {
          score = min(score ?? Infinity, run.time);
          won ||= run.time <= sprint.within;
          line = `80 km/h after ${run.time.toFixed(1)} s. Stop to try again.`;
          run = undefined;
        }
      }
    } else if (task === 2) {
      if (!settings.clutchOwn) {
        run = undefined;
        line = 'Take the clutch into your own hand.';
      } else if (standing && brake >= 0.5 && state === 'running') {
        run = { from: x, time: 0, back: 0, fuel };
        share = 0;
        line = `Drive ${hill.up} m up: no stall, at most ${hill.back * 100} cm back.`;
      } else if (run) {
        run.back = max(run.back, run.from - x);
        share = clamp((x - run.from) / hill.up, 0, 1);
        if (state !== 'running') {
          line = 'Stalled: Start again, hold the brake.';
          run = undefined;
        } else if (run.back > hill.back) {
          line = 'It rolled back: brake and try again.';
          run = undefined;
        } else if (share >= 1) {
          score = min(score ?? Infinity, Math.round(run.back * 100));
          won = true;
          line = `Up, ${Math.round(run.back * 100)} cm back.`;
          run = undefined;
        }
      }
    } else if (task === 3) {
      if (!run) {
        line ||= `${economy.length / 1000} km within ${economy.within / 60} min on at most ${economy.most} L/100 km.`;
        if (x > 0 && x < 1) {
          run = { from: 0, time: 0, back: 0, fuel };
        }
      } else if (run.time >= 0) {
        run.time += seconds;
        share = clamp(x / economy.length, 0, 1);
        const used = (((fuel - run.fuel) / density()) * 1e5) / max(100, x);
        line = `${(x / 1000).toFixed(2)} km, ${Math.max(0, economy.within - run.time).toFixed(0)} s left.`;
        if (x >= economy.length) {
          score = min(score ?? Infinity, used);
          won ||= used <= economy.most;
          line = `${used.toFixed(2)} L/100 km. Start over to retry.`;
          run.time = -1;
        } else if (run.time > economy.within) {
          line = 'Too late. Start over to retry.';
          run.time = -1;
        }
      }
    }
  }

  function reset() {
    v = x = high = crank = disc = wound = shift = time = fuel = force = heat = holds = slipping = share = 0;
    since = 1;
    temperature = 20;
    gear = settings.gearOwn ? settings.gear : 1;
    now = score = run = undefined;
    won = spins = false;
    line = '';
    for (const key of Object.keys(ledger) as (keyof typeof ledger)[]) {
      ledger[key] = 0;
    }
  }
  reset();

  /**
   * Everything behind the crank on by these seconds. `free` is the crank's speed after the engine's own step, rad/s, as if
   * nothing hung on it; 0 where the engine stands and was not stepped. `throttle` is the driver's, `burns` g/s of fuel.
   * Returns the crank's speed.
   */
  function step(
    seconds: number,
    free: number,
    { state, throttle, burns }: Readonly<{ state: PetrolState; throttle: number; burns: number }>,
  ) {
    const { spring, damper, disc: discInertia, wheel, drag, rolls, air, grip, driven } = petrolVehicle,
      inertia = settings.flywheel,
      m = mass(),
      stepped = free > 0 || crank >= floor;
    if (stepped) {
      ledger.engine += (inertia * (free ** 2 - crank ** 2)) / 2;
      crank = free;
    }
    time += seconds;
    since += seconds;
    shift = max(0, shift - seconds);
    const to = shift > 0 ? gear : wanted(throttle);
    if (to !== gear) {
      change(to);
    }
    if (shift > 0 && !settings.clutchOwn) {
      holds = 0;
    } else if (settings.clutchOwn) {
      holds = petrolVehicle.clutch * clamp((0.8 - settings.clutch) / 0.6, 0, 1) ** 2;
    } else {
      // It presses the plates together as the engine speeds up, so that it lets go before the engine can stall; and as the
      // gearbox does, so that the engine brakes while one rolls.
      const by = max(
        clamp(((crank * 30) / PI - 1100) / 900, 0, 1),
        clamp(((disc * 30) / PI - 1500) / 500, 0, 1),
      );
      holds = state === 'running' ? petrolVehicle.clutch * by ** 2 : 0;
    }

    const count = ceil(seconds / 5e-4),
      dt = seconds / count,
      ratio = overall(gear);
    for (let k = 0; k < count; k++) {
      const slope = grade(),
        cos = 1 / sqrt(1 + slope * slope),
        sin = slope * cos,
        /** N m at the gearbox's shaft that the tyre still holds. */
        most = (grip * driven * m * g * cos * wheel) / (ratio || 1),
        asked = ratio ? spring * wound + damper * (disc - (v * ratio) / wheel) : 0,
        shaft = clamp(asked, -most, most),
        both = (crank - disc + (shaft * dt) / discInertia) / (dt * (1 / inertia + 1 / discInertia)),
        /** What the clutch would take to bring the disc to rest against a crank that does not move. */
        rest = clamp(shaft - (disc * discInertia) / dt, -holds, holds),
        stands = state === 'off' && crank < floor,
        // A stopped engine's own resistance holds it, until the clutch drags it forward harder than that.
        stuck = stands && !crank && -rest <= petrolVehicle.holds,
        friction = stuck ? rest : clamp(both, -holds, holds);
      let crankNext = stuck ? 0 : crank - (friction * dt) / inertia;
      const discNext = disc + ((friction - shaft) * dt) / discInertia;
      if (stands && !stuck) {
        const held = min(max(0, crankNext), (petrolVehicle.holds * dt) / inertia);
        ledger.held += (inertia * (crankNext ** 2 - (crankNext - held) ** 2)) / 2;
        crankNext -= held;
      }
      if (crankNext < 0) {
        ledger.held -= (inertia * crankNext ** 2) / 2;
        crankNext = 0;
      }

      const resists = 0.5 * air * drag * v * abs(v),
        pushes = (shaft * ratio) / wheel,
        coasts = v + ((pushes - m * g * sin - resists) * dt) / m,
        braking = clamp(settings.brake, 0, 1) * grip,
        bound = (rolls + braking) * m * g * cos,
        rubs = clamp((-coasts * m) / dt, -bound, bound),
        next = coasts + (rubs * dt) / m,
        mean = (v + next) / 2,
        lost = -rubs * mean * dt;
      ledger.drag += resists * mean * dt;
      ledger.height += m * g * sin * mean * dt;
      ledger.brake += (lost * braking) / (rolls + braking);
      ledger.rolling += (lost * rolls) / (rolls + braking);

      const slips = (crank + crankNext - disc - discNext) / 2,
        warms = friction * slips * dt;
      ledger.clutch += warms;
      heat += warms;
      temperature += warms / 600 - ((temperature - 20) * dt) / 90;
      slipping = slips;

      spins = abs(asked) > most;
      if (ratio) {
        const turns = (disc + discNext) / 2 - (mean * ratio) / wheel,
          before = wound;
        wound = clamp(wound + turns * dt, -most / spring, most / spring);
        const stored = (spring * (wound ** 2 - before ** 2)) / 2,
          gone = shaft * turns * dt - stored;
        ledger[spins ? 'tyre' : 'damper'] += gone;
      }
      force += (pushes - force) * min(1, dt / 0.05);
      x += mean * dt;
      high += sin * mean * dt;
      v = next;
      crank = crankNext;
      disc = discNext;
    }
    fuel += burns * seconds;
    now = abs(v) > 1.5 ? ((burns / density()) * 1e5) / abs(v) : undefined;
    watch(seconds, state);
    if (state !== 'off') {
      return (crank = max(crank, floor));
    }
    return crank >= floor ? crank : 0;
  }
  return {
    step,
    reset,
    set(next: PetrolDriveSettings) {
      const other = next.task !== settings.task;
      settings = next;
      if (other) {
        reset();
      }
    },
    /** kg m² that the engine's step is to turn. */
    get inertia() {
      return settings.flywheel;
    },
    get reading(): PetrolDriveReading {
      return {
        time,
        kmh: v * 3.6,
        gear,
        shifting: shift > 0,
        clutch: { holds, slip: (slipping * 30) / PI, heat: heat / 1000, temperature },
        force,
        spins,
        distance: x,
        height: high,
        grade: grade(),
        now,
        mean: x > 100 ? ((fuel / density()) * 1e5) / x : undefined,
        litres: fuel / density(),
      };
    },
    get task(): PetrolDriveTaskState {
      return { task: settings.task, line, share, score, won };
    },
    get energy(): PetrolEnergy {
      return {
        ...ledger,
        stored:
          (settings.flywheel * crank ** 2 +
            petrolVehicle.disc * disc ** 2 +
            mass() * v * v +
            petrolVehicle.spring * wound ** 2) /
          2,
      };
    },
  };
}
