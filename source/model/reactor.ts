/**
 * A teaching model of a water-cooled power reactor in upright section: fuel plates in water, control rods from above,
 * and neutrons as particles. Lengths are world units from the top left corner, y down; times are scene seconds.
 *
 * All nuclear values are relative and set for this one layout, none belongs to a real material. The water is real: a
 * boiling water reactor's at 70 bar. Neutrons fly thousands of times slower than real ones, so a larger share than the
 * real 0.65 % has to come late, or the late ones would not matter.
 *
 * The scene runs this on the graphics chip (runtime/reactor-core.ts, fields/reactor-core.wgsl). Here it is worked out in
 * the same 32-bit numbers, for the state the scene opens in and for the tests.
 */
export const reactorField = { width: 1.9, height: 1.06 } as const;
const cell = 0.02;
export const reactorGrid = { nx: 95, ny: 53, cell } as const;

/** Fuel plates two cells wide every five, in cells; and a control rod in the middle of every second gap. */
export const reactorPlates = { left: 19, right: 76, top: 10, bottom: 45, pitch: 5, wide: 2 } as const;
export const core = {
  left: reactorPlates.left * cell,
  right: reactorPlates.right * cell,
  top: reactorPlates.top * cell,
  bottom: reactorPlates.bottom * cell,
} as const;
export const rodPlaces = [0.55, 0.75, 0.95, 1.15, 1.35] as const;
export const rodHalf = 0.014;

/** What the shader takes over by these names. */
export const reactorLaw = {
  /** Chances per unit of way: water slows and swallows a little, fuel swallows slow neutrons and some half-slowed ones, a control rod both. */
  waterBounce: 30,
  waterSwallows: 0.5,
  fuelBounce: 5,
  fuelTakesSlow: 24,
  fuelKeepsMiddle: 9,
  rodSwallows: 40,
  /** The most of any material, which sets how often a flight looks at what is around it. */
  most: 40,
  /** Of the slow neutrons a plate takes, the share that splits a nucleus. Two or three come out, equally often. */
  splitting: 0.8,
  /**
   * How far a neutron has slowed, as the logarithm of its energy: 0 at birth, `slow` at the water's own warmth. A bounce
   * on hydrogen leaves any share of the energy, equally likely; one bounce here stands for three.
   */
  slow: 18.2,
  bouncesInOne: 3,
  middleFrom: 7.6,
  middleTo: 14.5,
  speedSlow: 2,
  speedFast: 5,
  /** Water at 70 bar: it boils at 286 degrees; boiling it off takes as much heat as 278 degrees of warming. */
  inlet: 276,
  boils: 286,
  boilOff: 278,
  steamShare: 36.5 / 739.7,
  /** Share of its density liquid water loses with each degree. */
  thins: 0.0021,
  /** Set: how fast water rises, fuel warms by the splits of full power, gives heat to the water, and water mixes across. */
  rise: 0.35,
  fuelWarming: 180,
  handOver: 0.45,
  waterWarming: 0.1,
  mixing: 4,
  /** The share of the middle neutrons the plates take grows with the root of their temperature. */
  broadening: 0.02,
  /** Chance per second that a late neutron comes out: 5 s on average. */
  lateRate: 0.2,
  /** Neutrons of the steady source in one step, as real cores have one to start from. */
  source: 8,
} as const;
const law = reactorLaw;

export const neutronsPerSplit = 2.5,
  /** The share of neutrons that come late. */
  lateShare = 0.2,
  step = 1 / 60,
  /** Splits in a second at 100 % power. */
  fullPower = 30_000,
  /** How far slowed a neutron counts that is still to come. */
  waiting = -1,
  /** Numbers of a neutron: x, y, direction, how far slowed. */
  neutronFloats = 4,
  /** The most neutrons, waiting ones included: about twice what full power has. */
  neutronRoom = 1 << 18;

/** Both kinds of cells hold a heat in degrees: a plate its temperature, water past boiling also what went into steam. */
export const isPlate = (i: number, j: number) =>
  i >= reactorPlates.left &&
  i < reactorPlates.right &&
  j >= reactorPlates.top &&
  j < reactorPlates.bottom &&
  (i - reactorPlates.left) % reactorPlates.pitch < reactorPlates.wide;
export const plateCells =
  Math.ceil((reactorPlates.right - reactorPlates.left) / reactorPlates.pitch) *
  reactorPlates.wide *
  (reactorPlates.bottom - reactorPlates.top);

/** The tasks, as shares of full power, each to be held this many seconds and this close. */
export const reactorTasks = [1, 0.5] as const;
export const heldFor = 20,
  heldWithin = 0.05,
  tripAt = 1.2;
/** Rods move by this share of their length in a second by hand, and fall at this one. */
const byHand = 0.3,
  falling = 1.6,
  /** Where they stand when the scene opens: few percent of power, which only the source keeps up. */
  opening = 0.78;

export type ControlReading = Readonly<{
  /** How far each rod is in, 0 to 1, and where it is going. */
  rods: readonly number[];
  wanted: readonly number[];
  /** Share of full power. */
  power: number;
  /** The rods fell and nobody has drawn one since. */
  dropped: boolean;
  /** Which task is on (all done: their number), and the seconds held so far. */
  task: number;
  held: number;
}>;

/**
 * The share of the city that has light. The turbine gives nothing below a tenth of full power. Once the rods have dropped
 * it stops as the power falls, so the city is dark within seconds.
 */
export const cityLights = ({ power, dropped }: Pick<ControlReading, 'power' | 'dropped'>) =>
  Math.max(0, Math.min(1, dropped ? (power - 0.3) / 0.9 : (power - 0.1) / 0.85));

/** What the operator has: rods that follow a hand at their own pace, a gauge, tasks, and the limit at which all rods fall. */
export function createControls() {
  const rods = rodPlaces.map(() => opening),
    wanted = rodPlaces.map(() => opening);
  let power = 0,
    falls = false,
    dropped = false,
    task = 0,
    held = 0;
  const drop = () => {
    falls = dropped = true;
    wanted.fill(1);
  };
  return {
    rods,
    /** Sends a rod (or all) to a depth: 1 fully in, 0 fully out. */
    move(depth: number, rod?: number): void {
      if (!falls) {
        const to = Math.max(0, Math.min(1, depth));
        wanted.fill(to, rod, rod === undefined ? undefined : rod + 1);
        dropped = false;
      }
    },
    drop,
    /** One step of the drives. */
    drive(): void {
      const by = (falls ? falling : byHand) * step;
      for (let k = 0; k < rods.length; k++) {
        rods[k] += Math.max(-by, Math.min(by, wanted[k] - rods[k]));
      }
      falls &&= rods.some((depth) => depth < 1);
    },
    /** The splits of the last `seconds`. The gauge averages over half a second, or it would tremble with every neutron. */
    count(splits: number, seconds: number): void {
      power += (1 - Math.exp(-seconds / 0.5)) * (splits / seconds / fullPower - power);
      if (power > tripAt && !falls) {
        drop();
      }
      if (task < reactorTasks.length) {
        held = Math.abs(power - reactorTasks[task]) <= heldWithin ? held + seconds : 0;
        if (held >= heldFor) {
          task++;
          held = 0;
        }
      }
    },
    /** Puts the gauge where an opened core stands. */
    settle(at: number): void {
      power = at;
      task = held = 0;
    },
    get reading(): ControlReading {
      return { rods: [...rods], wanted: [...wanted], power, dropped, task, held };
    },
  };
}
export type Controls = ReturnType<typeof createControls>;

/** How a flight ended: not yet, swallowed or out of the picture, or by splitting a nucleus. */
type Hit = 'none' | 'gone' | 'split';

const f = Math.fround;
const scramble = (value: number) => {
  const state = (Math.imul(value, 747796405) + 2891336453) >>> 0,
    word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
};

/** The share of a cell that is steam, and with it how dense its water is against water at the inlet. */
export function steamIn(heat: number): number {
  const dry = Math.max(0, Math.min(1, f((heat - law.boils) / law.boilOff)));
  return f(dry / (dry + (1 - dry) * law.steamShare));
}
export function waterDensity(heat: number): number {
  const steam = steamIn(heat),
    liquid = 1 - law.thins * (Math.min(heat, law.boils) - law.inlet);
  return f((1 - steam) * liquid + steam * law.steamShare);
}

export type ReactorSettings = Readonly<{ late?: number; feedback?: boolean; seed?: number }>;

/** The core at work, with its controls. Without `feedback` neither steam nor warm fuel act on the neutrons. */
export function createReactor({ late = lateShare, feedback = true, seed = 1 }: ReactorSettings = {}) {
  const { nx, ny } = reactorGrid,
    controls = createControls(),
    { rods } = controls,
    fuel = Uint8Array.from({ length: nx * ny }, (_, c) => Number(isPlate(c % nx, Math.floor(c / nx)))),
    splits = new Uint32Array(nx * ny),
    one = { x: 0, y: 0, angle: 0, slowed: 0 };
  let heat = new Float32Array(nx * ny).fill(law.inlet),
    spare = heat.slice(),
    density = new Float32Array(nx * ny).fill(1),
    neutrons = new Float32Array(neutronFloats * neutronRoom),
    next = new Float32Array(neutronFloats * neutronRoom),
    count = 0,
    flying = 0,
    ticks = 0,
    random = 0,
    lastSplits = 0;
  // 24 bits, so that a 32-bit number holds it and it never rounds up to 1.
  const draw = () => ((random = scramble(random)) >>> 8) / 2 ** 24;
  const turn = () => f(2 * Math.PI * draw());
  const cellAt = (x: number, y: number) =>
    Math.min(ny - 1, Math.floor(f(y / cell))) * nx + Math.min(nx - 1, Math.floor(f(x / cell)));
  const inRod = (x: number, y: number) => {
    const k = Math.round(f(f(x - rodPlaces[0]) / 0.2));
    return (
      k >= 0 &&
      k < rodPlaces.length &&
      y < core.bottom &&
      Math.abs(f(x - f(rodPlaces[k]))) < rodHalf &&
      y < core.top + rods[k] * (core.bottom - core.top)
    );
  };
  /**
   * Flies `one` for `time` seconds or to its end. It looks around at random distances as short as the densest material
   * asks for, and passes on where there is less (Woodcock's method), which is exact for any time step and thin rods.
   */
  const fly = (time: number): Hit => {
    for (;;) {
      const { slowed } = one,
        speed = f(law.speedFast + f((law.speedSlow - law.speedFast) * slowed) / law.slow),
        way = f(-Math.log(1 - draw()) / law.most),
        left = f(time * speed),
        go = Math.min(way, left);
      one.x = f(one.x + f(go * f(Math.cos(one.angle))));
      one.y = f(one.y + f(go * f(Math.sin(one.angle))));
      if (one.x < 0 || one.y < 0 || one.x >= reactorField.width || one.y >= reactorField.height) {
        return 'gone';
      }
      if (way >= left) {
        return 'none';
      }
      time = f(time - f(way / speed));
      const lot = f(draw() * law.most),
        isSlow = slowed >= f(law.slow),
        isMiddle = slowed > law.middleFrom && slowed < law.middleTo,
        at = cellAt(one.x, one.y);
      if (fuel[at]) {
        const wider = feedback
            ? 1 + law.broadening * (Math.sqrt(heat[at] + 273) - Math.sqrt(law.inlet + 273))
            : 1,
          takes = isSlow ? law.fuelTakesSlow : isMiddle ? f(law.fuelKeepsMiddle * wider) : 0;
        if (lot < takes) {
          return isSlow && draw() < law.splitting ? 'split' : 'gone';
        }
        if (lot < takes + law.fuelBounce) {
          one.angle = turn();
        }
      } else if (inRod(one.x, one.y)) {
        if (slowed > law.middleFrom && lot < law.rodSwallows) {
          return 'gone';
        }
      } else {
        const swallows = isSlow ? f(law.waterSwallows * density[at]) : 0;
        if (lot < swallows) {
          return 'gone';
        }
        if (lot < f(swallows + f(law.waterBounce * density[at]))) {
          one.angle = turn();
          one.slowed = Math.min(f(law.slow), f(slowed - f(law.bouncesInOne * Math.log(1 - draw()))));
        }
      }
    }
  };
  const keep = (n: number, x: number, y: number, angle: number, slowed: number) => {
    // A full buffer drops what is born; the rods fall long before.
    if (n >= neutronRoom) {
      return n;
    }
    next.set([x, y, angle, slowed], neutronFloats * n);
    return n + 1;
  };
  /** Heat from the splits into the plates, from them into the water, up with the water and across it. */
  const warm = () => {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i,
          here = heat[c],
          l = i > 0 ? c - 1 : c,
          r = i < nx - 1 ? c + 1 : c;
        if (fuel[c]) {
          let gain = (law.fuelWarming * splits[c] * plateCells) / fullPower;
          for (const n of [l, r]) {
            gain -=
              step *
              (fuel[n]
                ? law.mixing * (here - heat[n])
                : law.handOver * (here - Math.min(heat[n], law.boils)));
          }
          spare[c] = here + gain;
        } else {
          const below = j < ny - 1 && !fuel[c + nx] ? heat[c + nx] : law.inlet;
          let gain = (law.rise / cell) * (below - here);
          for (const n of [l, r]) {
            gain += fuel[n]
              ? law.waterWarming * law.handOver * (heat[n] - Math.min(here, law.boils))
              : law.mixing * (heat[n] - here);
          }
          spare[c] = here + step * gain;
        }
      }
    }
    [heat, spare] = [spare, heat];
    if (feedback) {
      for (let c = 0; c < heat.length; c++) {
        density[c] = waterDensity(heat[c]);
      }
    }
  };
  const tick = () => {
    controls.drive();
    splits.fill(0);
    let kept = 0,
      total = 0;
    flying = 0;
    const base = scramble(ticks++ ^ Math.imul(seed, 0x9e3779b9));
    for (let n = 0; n < count; n++) {
      random = scramble(n ^ base);
      const o = neutronFloats * n;
      one.x = neutrons[o];
      one.y = neutrons[o + 1];
      one.angle = neutrons[o + 2];
      one.slowed = neutrons[o + 3];
      let time = f(step);
      if (one.slowed === waiting) {
        if (draw() >= law.lateRate * step) {
          kept = keep(kept, one.x, one.y, one.angle, waiting);
          continue;
        }
        one.slowed = 0;
        time = f(step * draw());
      }
      const hit = fly(time);
      if (hit === 'none') {
        kept = keep(kept, one.x, one.y, one.angle, one.slowed);
        flying++;
      } else if (hit === 'split') {
        total++;
        splits[cellAt(one.x, one.y)]++;
        for (let out = draw() < 0.5 ? 3 : 2; out > 0; out--) {
          const comesLate = draw() < late;
          kept = keep(kept, one.x, one.y, turn(), comesLate ? waiting : 0);
          flying += comesLate ? 0 : 1;
        }
      }
    }
    for (let k = 0; k < law.source; k++) {
      random = scramble(base ^ (0x5bd1e995 + k));
      kept = keep(kept, f(0.6 + 0.7 * draw()), f(0.35 + 0.4 * draw()), turn(), 0);
    }
    count = kept;
    [neutrons, next] = [next, neutrons];
    lastSplits = total;
    controls.count(total, step);
    warm();
  };
  return {
    controls,
    move: controls.move,
    advance(seconds: number): void {
      for (let n = Math.round(seconds / step); n > 0; n--) {
        tick();
      }
    },
    /** New neutrons for each one that ends, with rods, water and fuel as they are now, and how long one lives. */
    multiplication(population = 2000, generations = 30, settling = 8): { k: number; life: number } {
      let born: number[] = [],
        made = 0,
        lived = 0;
      random = scramble(seed ^ 77);
      for (let n = 0; n < population; n++) {
        born.push(0.4 + 1.1 * draw(), 0.25 + 0.6 * draw());
      }
      for (let g = 0; g < generations + settling; g++) {
        const children: number[] = [];
        for (let n = 0; n < population; n++) {
          const pick = 2 * Math.floor((draw() * born.length) / 2);
          one.x = born[pick];
          one.y = born[pick + 1];
          one.angle = turn();
          one.slowed = 0;
          // Its life in time steps, as the running reactor counts it.
          let hit: Hit,
            age = 0;
          do {
            hit = fly(step);
            age += step;
          } while (hit === 'none');
          if (g >= settling) {
            lived += age;
          }
          if (hit === 'split') {
            for (let out = draw() < 0.5 ? 3 : 2; out > 0; out--) {
              children.push(one.x, one.y);
            }
          }
        }
        if (g >= settling) {
          made += children.length / 2;
        }
        if (children.length) {
          born = children;
        }
      }
      const ends = population * generations;
      return { k: made / ends, life: lived / ends };
    },
    /** For checks: rods at once where they should be, and all water as if this share of it were steam. */
    set(depth: number, steam?: number): void {
      rods.fill(depth);
      controls.move(depth);
      if (steam !== undefined) {
        density.fill(1 - steam * (1 - law.steamShare));
      }
    },
    get power() {
      return controls.reading.power;
    },
    get state() {
      return { neutrons, count, flying, heat, density, fuel, rods, splits: lastSplits };
    },
  };
}
export type Reactor = ReturnType<typeof createReactor>;

let opened:
  | Readonly<{
      neutrons: Float32Array<ArrayBuffer>;
      count: number;
      heat: Float32Array<ArrayBuffer>;
      power: number;
    }>
  | undefined;
/** The core as the scene opens: at a few percent, as it has stood for a long time. */
export function openedReactor() {
  if (!opened) {
    const reactor = createReactor();
    // Longer than the late neutrons and the heat take to come to rest.
    reactor.advance(40);
    let mean = 0;
    for (let n = 0; n < 60; n++) {
      reactor.advance(step);
      mean += reactor.state.splits / fullPower;
    }
    const { neutrons, count, heat } = reactor.state;
    opened = { neutrons: neutrons.slice(0, neutronFloats * count), count, heat: heat.slice(), power: mean };
  }
  return opened;
}
