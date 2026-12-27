/**
 * Three equal towers, each a chain of storeys in SI units: every floor is a mass that moves sideways only, and what lies
 * between two floors resists their moving apart. One tower stands on bearings, one carries a weight that hangs at its top.
 */
export const towerKinds = ['plain', 'bearings', 'weight'] as const;
export type TowerKind = (typeof towerKinds)[number];

const storeys = 10,
  height = 4,
  width = 9;
export const towerBuild = {
  storeys,
  /** Metres. */
  height,
  width,
  /** Of a floor with its storey: 180 kg to the cubic metre, as a steel frame with its floors and glass has. */
  mass: 180 * width * width * height,
  /** Seconds of the slowest sway. ASCE 7-16, 12.8.2, puts a steel frame of 40 m between 1.4 and 1.9 s. */
  period: 2,
  /**
   * Drifts of a storey as shares of its height. FEMA 356, table C1-3, has steel frames as good as new up to 0.7%, badly bent
   * at 2.5% and about to fall at 5%.
   */
  yields: 0.012,
  breaks: 0.05,
} as const;
/** The slab over the bearings weighs more than a floor. */
const footMass = 1.5 * towerBuild.mass,
  /** What a bent storey still gains in resistance as it bends on, a share of its first stiffness. */
  hardening = 0.03,
  /** The share of a storey's resistance that is gone when it is about to give way. */
  torn = 0.7,
  gravity = 9.81;
/** Metres a storey comes down when it gives way. */
export const crushedStorey = 0.72 * height;
/**
 * Metres over which a whole storey's columns fold, and how many times the weight they bear they hold meanwhile (steel:
 * about three). What lands harder than that crushes the next storey as well, and so on (Bažant and Zhou 2002).
 */
const folds = 0.5,
  spare = 3,
  /** The share of its speed that a falling block keeps as the next storey starts to give way. */
  keeps = 0.8;
/** Vortices leave a square tower this often in the time the wind goes its width: EN 1991-1-4, figure E.1. */
export const strouhal = 0.12;
const airDensity = 1.25,
  /**
   * How hard the eddies pull sideways, per dynamic pressure and width. EN 1991-1-4, table E.2, gives 1.1 for smooth wind
   * and eddies as one from foot to top; less stands for the gusts and the ends of a real tower.
   */
  sidePull = 0.7,
  /** Facchinetti, de Langre and Biolley (2004), J. Fluids Struct. 19: how the wake keeps its beat and feels the tower. */
  wakeGrowth = 0.3,
  wakeFeels = 12;

export type TowerSettings = Readonly<{
  /** Share of critical damping of the slowest sway. */
  damping: number;
  /** Seconds in which the tower as one block would swing on its bearings; how damped; metres to the edge of its pit. */
  bearings: number;
  bearingDamping: number;
  gap: number;
  /** Whether the bearings are held fast, as in a storm. */
  locked: boolean;
  /** Seconds in which the weight swings; how damped; its share of the tower's mass. */
  weight: number;
  weightDamping: number;
  share: number;
}>;
/** Metres the weight can swing before it meets its rubber stop. */
export const weightRoom = 1;

const floorMass = towerBuild.mass,
  own = (2 * Math.PI) / towerBuild.period,
  /**
   * Stiffer toward the foot, so that the slowest sway bends every storey alike. What the weight above takes from a leaning
   * storey is made up for, so that this is what is left.
   */
  stiffness = Array.from(
    { length: storeys + 1 },
    (_, i) => (own * own * floorMass * (storeys * (storeys + 1) - i * (i - 1))) / 2,
  ),
  /** What the weight above a leaning storey pushes it on with, per metre. */
  leaning = Array.from({ length: storeys + 1 }, (_, i) => ((storeys - i + 1) * floorMass * gravity) / height);
/**
 * Metres a storey can bend and come back whole. Japan's building law makes upper storeys stronger than their load at the
 * foot's share would ask for (its factor Ai), as they also whip.
 */
const yieldAt = Array.from({ length: storeys + 1 }, (_, i) => {
  const above = Math.min(1, (storeys - i + 1) / storeys),
    extra = 1 + ((1 / Math.sqrt(above) - above) * 2 * towerBuild.period) / (1 + 3 * towerBuild.period);
  return (towerBuild.yields * height * extra * above * stiffness[1]) / stiffness[i];
});
/**
 * Newtons of sideways force at which storey i of an unhurt tower starts to bend for good. The bearings and the weight have no
 * strength in the model, so their forces are measured against the storey they push on.
 */
export const storeyStrength = (i: number) => (stiffness[i] + leaning[i]) * yieldAt[i];
/** The tower's mass as its slowest sway feels it at the top. */
export const swayingMass =
  floorMass * Array.from({ length: storeys }, (_, k) => ((k + 1) / storeys) ** 2).reduce((a, b) => a + b);

/** A tower's springs, dampers and masses besides its storeys. Node 0 is its foot, then its floors, then the weight. */
function fittings(kind: TowerKind, settings: TowerSettings) {
  const whole = footMass + storeys * floorMass,
    slow = (2 * Math.PI) / settings.bearings,
    swing = (2 * Math.PI) / settings.weight,
    mass = settings.share * storeys * floorMass;
  return {
    slides: kind === 'bearings' && !settings.locked,
    bearing: whole * slow * slow,
    bearingDamper: 2 * settings.bearingDamping * whole * slow,
    hangs: kind === 'weight',
    mass,
    cable: mass * swing * swing,
    cableDamper: 2 * settings.weightDamping * mass * swing,
  };
}

export type Tower = {
  readonly kind: TowerKind;
  /** Metres and metres a second aside of the ground at rest. */
  readonly x: Float64Array;
  readonly v: Float64Array;
  /** Of storey i, between floors i − 1 and i: how far it has bent for good, the furthest it bent (a share of its height), and … */
  readonly bent: Float64Array;
  readonly worst: Float64Array;
  /** … since it gave way, the metres it came down and how fast; before that −1. */
  readonly fallen: Float64Array;
  readonly falls: Float64Array;
  /**
   * Of storey i: the force in its frame as a share of the most it can still bear, 0 to 1 — at 1 it bends for good. 0 once it
   * gave way. The 3% it gains by bending on is left out.
   */
  readonly load: Float64Array;
  /** Newtons through the bearings, their dampers and the pit's edge counted, and in the hung weight's cables and stops. */
  bearingForce: number;
  cablePull: number;
  /** The wake: positive while it pulls to the right; about 2 at its peak. */
  wake: number;
  wakeSpeed: number;
  /** Watts that the weight's damper and the bearings turn to heat. */
  heat: number;
  /** Joules its storeys have swallowed in bending for good, since what listens last took them. */
  swallowed: number;
  /** How often it has hit the edge of its pit, and whether it lies against it. */
  bumps: number;
  touching: boolean;
};
export function createTower(kind: TowerKind): Tower {
  const list = (value = 0) => new Float64Array(storeys + 2).fill(value);
  return {
    kind,
    x: list(),
    v: list(),
    bent: list(),
    worst: list(),
    fallen: list(-1),
    falls: list(),
    load: list(),
    bearingForce: 0,
    cablePull: 0,
    wake: 0,
    wakeSpeed: 0,
    heat: 0,
    swallowed: 0,
    bumps: 0,
    touching: false,
  };
}

/** What acts on a tower for one step. */
export type TowerPush = Readonly<{
  /** Metres and metres a second that the ground is aside. */
  ground: number;
  groundSpeed: number;
  /** Metres a second. */
  wind: number;
  /** A hand that draws a node towards a place (x), in metres; a floor takes all others along. */
  hand?: Readonly<{ node: number; x: number }>;
  /** Newtons on the top floor. */
  force?: number;
}>;
/** Seconds. Steps longer than this follow the fastest sway badly. */
export const towerStep = 1 / 500;
const pushes = new Float64Array(storeys + 2);

/** Moves a tower by one step of `towerStep`. */
export function stepTower(
  tower: Tower,
  settings: TowerSettings,
  { ground, groundSpeed, wind, hand, force = 0 }: TowerPush,
) {
  const { x, v, bent, worst, fallen, falls, load } = tower,
    { slides, bearing, bearingDamper, hangs, mass, cable, cableDamper } = fittings(tower.kind, settings),
    dt = towerStep,
    top = storeys,
    weight = storeys + 1,
    f = pushes.fill(0);
  if (!slides) {
    x[0] = ground;
    v[0] = groundSpeed;
  }
  for (let i = 1; i <= storeys; i++) {
    const drift = x[i] - x[i - 1],
      first = stiffness[i] + leaning[i],
      broken = fallen[i] >= 0,
      down = broken ? fallen[i] / crushedStorey : 0,
      // Its joints tear one after the other as it bends further.
      hurt = Math.max(
        0,
        Math.min(1, (worst[i] * height - yieldAt[i]) / (towerBuild.breaks * height - yieldAt[i])),
      ),
      // What gave way holds little as it comes down, and rubs on its rubble once it lies.
      holds = broken ? (down < 1 ? 0.08 : 0.5) : 1 - torn * hurt,
      most = yieldAt[i];
    const give = drift - bent[i];
    if (Math.abs(give) > most) {
      tower.swallowed += holds * first * (1 - hardening) * most * (Math.abs(give) - most);
      bent[i] = drift - Math.sign(give) * most;
    }
    const push =
      holds * first * ((broken ? 0 : hardening) * drift + (1 - hardening) * (drift - bent[i])) -
      (1 - down) * leaning[i] * drift +
      ((2 * settings.damping) / own) *
        stiffness[i] *
        (broken ? (down < 1 ? 0.5 : 12) : 1) *
        (v[i] - v[i - 1]);
    f[i] -= push;
    f[i - 1] += push;
    worst[i] = Math.max(worst[i], Math.abs(drift) / height);
    if (broken) {
      if (down < 1) {
        falls[i] += 0.5 * gravity * dt;
        fallen[i] = Math.min(crushedStorey, fallen[i] + falls[i] * dt);
        if (fallen[i] === crushedStorey) {
          let [under, over] = [i - 1, i + 1];
          while (fallen[under] >= 0) {
            under--;
          }
          while (fallen[over] >= 0) {
            over++;
          }
          const borne = (k: number) => storeys - k + 1,
            next = [under, over].find(
              (k) =>
                k > 0 && k <= storeys && 0.5 * borne(i) * falls[i] ** 2 > spare * folds * gravity * borne(k),
            );
          if (next) {
            fallen[next] = 0;
            falls[next] = keeps * falls[i];
          }
        }
      }
    } else if (worst[i] > towerBuild.breaks) {
      fallen[i] = 0;
    }
    load[i] = fallen[i] >= 0 ? 0 : Math.min(1, Math.abs(drift - bent[i]) / most);
  }
  tower.heat = 0;
  tower.bearingForce = tower.cablePull = 0;
  if (slides) {
    const off = x[0] - ground,
      speed = v[0] - groundSpeed,
      into = Math.abs(off) - settings.gap;
    let through = bearing * off + bearingDamper * speed;
    tower.heat = bearingDamper * speed * speed;
    if (into > 0) {
      // The edge of the pit: concrete with a buffer of rubber.
      const stiff = 40 ** 2 * footMass;
      through += Math.sign(off) * Math.max(0, stiff * into + 0.6 * 40 * footMass * speed * Math.sign(off));
      tower.bumps += tower.touching ? 0 : 1;
    }
    tower.touching = into > 0;
    f[0] -= through;
    tower.bearingForce = Math.abs(through);
  }
  if (hangs) {
    const off = x[weight] - x[top],
      speed = v[weight] - v[top],
      into = Math.abs(off) - weightRoom;
    let pull = cable * off + cableDamper * speed;
    if (into > 0) {
      pull += Math.sign(off) * mass * (30 ** 2 * into + 0.5 * 30 * speed * Math.sign(off));
    }
    f[weight] -= pull;
    f[top] += pull;
    tower.cablePull = Math.abs(pull);
    tower.heat = cableDamper * speed * speed;
  }
  if (wind > 0) {
    const pull = (0.5 * airDensity * wind * wind * sidePull * width * height * tower.wake) / 2;
    for (let i = 1; i <= storeys; i++) {
      f[i] += pull;
    }
  }
  f[top] += force;
  if (hand) {
    const { node, x: to } = hand,
      held = node === weight ? mass : node === 0 ? footMass + storeys * floorMass : floorMass,
      pull = held * (14 ** 2 * (to - x[node]) - 14 * v[node]);
    if (node === 0 || node === weight) {
      f[node] += pull;
    } else {
      // Harder the higher they are, so that every storey bends alike.
      for (let i = 1; i <= storeys; i++) {
        f[i] += (pull * i) / storeys;
      }
    }
  }
  const before = v[top];
  for (let i = slides ? 0 : 1; i < storeys + (hangs ? 2 : 1); i++) {
    v[i] += (f[i] / (i === 0 ? footMass : i === weight ? mass : floorMass)) * dt;
    x[i] += v[i] * dt;
  }
  if (wind > 0) {
    const beat = (2 * Math.PI * strouhal * wind) / width;
    tower.wakeSpeed +=
      dt *
      ((wakeFeels * (v[top] - before)) / dt / width -
        wakeGrowth * beat * (tower.wake ** 2 - 1) * tower.wakeSpeed -
        beat * beat * tower.wake);
    tower.wake += dt * tower.wakeSpeed;
  }
}

/** How far the top of a tower has moved aside of its own foot. */
export const towerBend = ({ x }: Tower) => x[storeys] - x[0];
/** Seconds between two eddies on one side, and the wind that brings them so. */
export const eddyRhythm = (wind: number) => width / (strouhal * wind);

/**
 * How far the top of an unhurt tower sways beside its foot in lasting shaking with one rhythm: `ground` metres of the
 * ground to either side, or `wind` metres a second whose eddies come in that rhythm.
 */
export function steadyBend(
  kind: TowerKind,
  settings: TowerSettings,
  period: number,
  push: Readonly<{ ground: number } | { wind: number } | { force: number }>,
): number {
  const { slides, bearing, bearingDamper, hangs, mass, cable, cableDamper } = fittings(kind, settings),
    w = (2 * Math.PI) / period,
    count = storeys + (hangs ? 2 : 1),
    // Each link between node i − 1 and i as a stiffness with its damper; link 0 holds the foot to the ground.
    link = (i: number): readonly [number, number] =>
      i === 0
        ? slides
          ? [bearing, w * bearingDamper]
          : [1e15, 0]
        : i <= storeys
          ? [stiffness[i], ((2 * settings.damping) / own) * w * stiffness[i]]
          : i === count - 1 && hangs
            ? [cable, w * cableDamper]
            : [0, 0],
    masses = (i: number) => (i === 0 ? footMass : i <= storeys ? floorMass : mass),
    ground = 'ground' in push ? push.ground : 0,
    each = 'wind' in push ? 0.5 * airDensity * push.wind ** 2 * sidePull * width * height : 0;
  // From the free end on, each node as a share (`ratio`) of the one under it and what its own load adds (`lone`), complex.
  const ratio: [number, number][] = [],
    lone: [number, number][] = [];
  let stiff: readonly [number, number] = [0, 0],
    load: readonly [number, number] = [0, 0];
  for (let i = count - 1; i >= 0; i--) {
    const [k, c] = link(i),
      re = stiff[0] + k - masses(i) * w * w,
      im = stiff[1] + c,
      size = re * re + im * im,
      force = i > 0 && i <= storeys ? each + (i === storeys && 'force' in push ? push.force : 0) : 0,
      loaded = [load[0] + force, load[1]] as const,
      over = (a: number, b: number): [number, number] => [(a * re + b * im) / size, (b * re - a * im) / size];
    ratio[i] = over(k, c);
    lone[i] = over(...loaded);
    // What node i − 1 feels: k(x[i − 1] − x[i]).
    stiff = [k - k * ratio[i][0] + c * ratio[i][1], c - k * ratio[i][1] - c * ratio[i][0]];
    load = [k * lone[i][0] - c * lone[i][1], k * lone[i][1] + c * lone[i][0]];
  }
  let at: readonly [number, number] = [ground, 0],
    foot = at;
  for (let i = 0; i <= storeys; i++) {
    at = [
      ratio[i][0] * at[0] - ratio[i][1] * at[1] + lone[i][0],
      ratio[i][0] * at[1] + ratio[i][1] * at[0] + lone[i][1],
    ];
    if (i === 0) {
      foot = at;
    }
  }
  return Math.hypot(at[0] - foot[0], at[1] - foot[1]);
}

/**
 * The ground of an earthquake like Mexico City's in 1985, whose clay swayed for half a minute in one rhythm: waves close to
 * that rhythm, weak faster ones, and a slow surge that needs three to five times as long. In rhythms, not seconds.
 */
const quakeWaves = ((): readonly (readonly [turn: number, size: number, phase: number])[] => {
  let seed = 5;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
    waves = [
      ...Array.from({ length: 7 }, (_, k) => [0.9 + 0.1 * (k / 3), 1 - Math.abs(k - 3) / 5] as const),
      ...Array.from({ length: 6 }, (_, k) => [1.7 + 0.37 * k, 0.16] as const),
      ...Array.from({ length: 4 }, (_, k) => [0.2 + 0.05 * k, 0.8] as const),
    ].map(
      ([often, speed]) => [2 * Math.PI * often, speed / (2 * Math.PI * often), 2 * Math.PI * next()] as const,
    );
  let fastest = 0;
  for (let at = 0; at < 14; at += 0.02) {
    fastest = Math.max(
      fastest,
      Math.abs(
        waves.reduce((sum, [turn, size, phase]) => sum + turn * size * Math.cos(turn * at + phase), 0),
      ),
    );
  }
  return waves.map(([turn, size, phase]) => [turn, size / fastest, phase]);
})();
/** Seconds that a quake like a real one grows, holds and fades. */
export const quakeSeconds = { grows: 5, fades: 22, ends: 32 } as const;
/** How far aside the ground is after so many rhythms, for a top speed of one metre a rhythm. */
export const groundWave = (rhythms: number, pure: boolean) =>
  pure
    ? Math.sin(2 * Math.PI * rhythms) / (2 * Math.PI)
    : quakeWaves.reduce((sum, [turn, size, phase]) => sum + size * Math.sin(turn * rhythms + phase), 0);
