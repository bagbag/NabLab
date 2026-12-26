import type { HeatPumpReading } from '../model/heat-pump';
import { behindValve, cutaway, type PumpPart } from '../model/heat-pump-scene';

/** What moves in the machine to be seen (nothing of it is reckoned with): eight floats a grain. */
export const grainFloats = 8;
export const mostGrains = 1400;
export const grainKinds = { gas: 0, bubble: 1, droplet: 2 } as const;
type Kind = (typeof grainKinds)[keyof typeof grainKinds];
type Grain = {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  /** How large it gets before it lets go or bursts. */
  full: number;
  age: number;
  life: number;
  /** In a pipe: how far along the loop it is, and how far off its middle, -1 to 1. */
  along: number;
  off: number;
  celsius: number;
};

const { coil, warm, cold, valve, compressor, pipe } = cutaway;
/** The loop from the valve on, as a line with corners, and how far along it each of them lies. */
const corners: readonly (readonly [number, number])[] = [
  [valve.x, valve.y],
  [valve.x, cold],
  [coil.left, cold],
  [coil.right, cold],
  [compressor.pipe, cold],
  [compressor.pipe, compressor.y],
  [compressor.pipe, warm],
  [coil.right, warm],
  [coil.left, warm],
  [valve.x, warm],
  [valve.x, valve.y],
];
const places = corners.reduce<number[]>((sums, [x, y], k) => {
  const before = corners[k - 1];
  return [...sums, k ? sums[k - 1] + Math.hypot(x - before[0], y - before[1]) : 0];
}, []);
const [, , evaporatorStart, evaporatorEnd, , pressed, , condenserStart, condenserEnd, , loop] = places;

function onLine(along: number): readonly [number, number] {
  const at = Math.max(0, Math.min(loop - 0.01, along)),
    k = places.findLastIndex((place) => place <= at),
    share = (at - places[k]) / (places[k + 1] - places[k]);
  return [
    corners[k][0] + share * (corners[k + 1][0] - corners[k][0]),
    corners[k][1] + share * (corners[k + 1][1] - corners[k][1]),
  ];
}
/** A place on the loop with its corners rounded, and the way there. */
function onLoop(along: number) {
  const [ax, ay] = onLine(along - 26),
    [bx, by] = onLine(along + 26),
    [mx, my] = onLine(along),
    length = Math.hypot(bx - ax, by - ay) || 1;
  return {
    x: (ax + bx + 2 * mx) / 4,
    y: (ay + by + 2 * my) / 4,
    wayX: (bx - ax) / length,
    wayY: (by - ay) / length,
  };
}

/** How much of the coil's height the liquid takes in the picture. A real one is far lower: gas takes nearly all the room. */
export const liquidShare = (vapour: number) =>
  vapour <= 0 ? 1 : vapour >= 1 ? 0 : 1 - Math.min(1, vapour) ** 0.55;

/** A drawn turn of the compressor stands for this many. */
export const slowed = 80;

export type PumpDrop = Readonly<{ x: number; y: number; part: PumpPart; enthalpy: number; pressure: number }>;
export type PumpFlow = Readonly<{
  grains: Float32Array<ArrayBuffer>;
  count: () => number;
  /** Where the compressor's piston touches the wall, in turns from its vane on. */
  turn: () => number;
  /** How far the waves on the liquid and the rising heat have come. */
  waves: () => number;
  heat: () => number;
  drop: () => PumpDrop;
  advance(reading: HeatPumpReading, speed: number, seconds: number): void;
}>;

/** Bubbles, droplets and streaks of gas that go as the calculated state says, and one drop to follow. */
export function createPumpFlow(random: () => number = Math.random): PumpFlow {
  const grains = new Float32Array(grainFloats * mostGrains),
    owed = new Float64Array(64);
  let live: Grain[] = [],
    turn = 0.3,
    waves = 0,
    heat = 0;
  // The drop: seconds of its way at the usual flow, and in the compressor its angle there.
  let progress = 1.2,
    held: { angle: number; turns: number; last: number } | undefined,
    height = 0.5,
    drop: PumpDrop = { x: valve.x, y: valve.y, part: 'valve', enthalpy: 0, pressure: 1 };

  /** How many of something that comes `rate` times a second come now. */
  const due = (what: number, rate: number, seconds: number) => {
    owed[what] += rate * seconds;
    const whole = Math.floor(owed[what]);
    owed[what] -= whole;
    return Math.min(20, whole);
  };
  const add = (grain: Partial<Grain> & Pick<Grain, 'kind' | 'size' | 'life' | 'celsius'>) => {
    if (live.length < mostGrains) {
      live.push({ x: 0, y: 0, vx: 0, vy: 0, full: grain.size, age: 0, along: -1, off: 0, ...grain });
    }
  };
  /** The state at x in a coil, between the middles of its pieces. */
  const inCoil = ({ cells }: HeatPumpReading['condenser'], x: number) => {
    const at = Math.max(
        0,
        Math.min(cells.length - 1, ((coil.right - x) / (coil.right - coil.left)) * cells.length - 0.5),
      ),
      k = Math.min(cells.length - 2, Math.floor(at)),
      share = at - k,
      mix = (key: 'vapour' | 'temperature' | 'enthalpy' | 'density') =>
        cells[k][key] + share * (cells[k + 1][key] - cells[k][key]);
    return {
      vapour: mix('vapour'),
      temperature: mix('temperature'),
      enthalpy: mix('enthalpy'),
      density: mix('density'),
    };
  };
  /** The state of what is at a place on the loop. */
  const stateAt = (along: number, reading: HeatPumpReading) => {
    const { condenser, evaporator, discharge } = reading;
    if (along < evaporatorStart) {
      return { ...behindValve(reading), enthalpy: reading.beforeValve, pressure: evaporator.pressure };
    }
    if (along < pressed) {
      const x = along < evaporatorEnd ? coil.left + along - evaporatorStart : coil.right;
      return { ...inCoil(evaporator, x), pressure: evaporator.pressure };
    }
    if (along < condenserStart) {
      return { ...discharge, pressure: condenser.pressure };
    }
    const x = along < condenserEnd ? coil.right - (along - condenserStart) : coil.left;
    return { ...inCoil(condenser, x), pressure: condenser.pressure };
  };
  const coilOf = (along: number) =>
    along > evaporatorStart && along < evaporatorEnd
      ? cold
      : along > condenserStart && along < condenserEnd
        ? warm
        : undefined;

  function moveDrop(reading: HeatPumpReading, speed: number, seconds: number) {
    // Seconds at the usual flow on each stretch of the loop; the compressor's is a turn of its own.
    const stretches = [2.2, 0.8, 6.5, 0.8, 1, 1, 0.8, 6.5, 0.9, 1.9],
      usual = 0.0112;
    let at = 0,
      k = 0,
      start = 0;
    while (k < stretches.length - 1 && start + stretches[k] <= progress) {
      start += stretches[k++];
    }
    if (held) {
      // It fills the room behind the piston for one turn and is squeezed ahead of it in the next.
      const { pipe: port, x, y, chamber } = compressor;
      if (turn < held.last) {
        held.turns++;
      }
      held.last = turn;
      const asked = held.turns ? turn + 0.4 * (1 - turn) : Math.max(0.11, 0.4 * turn);
      held.angle += (asked - held.angle) * Math.min(1, 9 * seconds);
      const angle = 2 * Math.PI * held.angle,
        out = 0.84 * chamber,
        squeezed = held.turns ? turn : 0,
        { condenser, evaporator, suction, discharge } = reading;
      drop = {
        x: Math.min(port, x + out * Math.cos(angle)),
        y: y + out * Math.sin(angle),
        part: 'compressor',
        enthalpy: suction + squeezed * (discharge.enthalpy - suction),
        pressure: evaporator.pressure * (condenser.pressure / evaporator.pressure) ** squeezed,
      };
      if (held.turns > 1 || (held.turns && held.angle > 0.87)) {
        held = undefined;
      }
      return;
    }
    const flow = k < 5 && k > 1 ? reading.compressorFlow : reading.valveFlow,
      before = progress;
    progress += seconds * Math.max(0, Math.min(2, flow / usual)) || 0;
    const door = stretches.slice(0, 5).reduce((sum, part) => sum + part);
    if (before < door && progress >= door && speed > 0) {
      progress = door;
      held = { angle: 0.11, turns: 0, last: turn };
      return;
    }
    const round = stretches.reduce((sum, part) => sum + part);
    progress %= round;
    start = 0;
    for (k = 0; k < stretches.length - 1 && start + stretches[k] <= progress; k++) {
      start += stretches[k];
    }
    const share = (progress - start) / stretches[k];
    // From the chamber's upper port on.
    const [low, high] = [places[k] + (k === 5 ? 70 : 0), places[k + 1] - (k === 4 ? 70 : 0)];
    at = low + share * (high - low);
    const place = onLoop(at),
      { vapour, enthalpy, pressure } = stateAt(at, reading),
      inside = coilOf(at),
      // On the liquid while there is some, in the middle of the gas after that.
      asked = inside && vapour > 0 && vapour < 0.93 ? Math.max(0.12, liquidShare(vapour)) : 0.5;
    height += (asked - height) * Math.min(1, 3 * seconds);
    drop = {
      x: place.x,
      y: inside ? inside + coil.half * (1 - 2 * height) : place.y,
      part:
        at < evaporatorStart || k === 9
          ? 'valve'
          : at < evaporatorEnd
            ? 'evaporator'
            : at < condenserStart
              ? 'compressor'
              : 'condenser',
      enthalpy,
      pressure,
    };
  }

  function born(reading: HeatPumpReading, speed: number, seconds: number) {
    const { condenser, evaporator } = reading,
      pieces = condenser.cells.length,
      wide = (coil.right - coil.left) / pieces;
    for (let k = 0; k < pieces; k++) {
      const x = () => coil.right - (k + random()) * wide;
      // Bubbles start where heat enters the liquid, at the coil's floor.
      const boiling = evaporator.cells[k],
        into = evaporator.heat[k],
        depth = 2 * coil.half * liquidShare(boiling.vapour);
      if (into > 0 && boiling.vapour > 0 && boiling.vapour < 1 && depth > 7) {
        for (let n = due(k, 34 * into, seconds); n > 0; n--) {
          add({
            kind: grainKinds.bubble,
            x: x(),
            y: cold + coil.half - 2,
            size: 1,
            full: Math.min(0.42 * depth, 4 + 11 * random() ** 2),
            life: 9,
            celsius: boiling.temperature,
          });
        }
      }
      // Droplets form on the back wall where gas gives its heat off, more of them near the top.
      const turning = condenser.cells[k],
        off = -condenser.heat[k],
        room = 2 * coil.half * (1 - liquidShare(turning.vapour));
      if (off > 0 && turning.vapour > 0 && turning.vapour < 1.02 && room > 8) {
        for (let n = due(20 + k, 26 * off, seconds); n > 0; n--) {
          add({
            kind: grainKinds.droplet,
            x: x(),
            y: warm - coil.half + 3 + room * 0.75 * random() ** 1.6,
            size: 0.6,
            full: 3 + 4.5 * random() ** 2,
            life: 9,
            celsius: turning.temperature,
          });
        }
      }
    }
    // Streaks where there is gas.
    for (let n = due(40, 150, seconds); n > 0; n--) {
      const along = random() * loop,
        { vapour, temperature } = stateAt(along, reading);
      if (vapour > 0.02 && Math.abs(along - pressed) > 66 && along > 24 && along < loop - 70) {
        add({
          kind: grainKinds.gas,
          along,
          off: 1.7 * random() - 0.85,
          size: 1.1 + random(),
          life: 0.5 + 0.7 * random(),
          celsius: temperature,
        });
      }
    }
    // Behind the valve part of the liquid flashes to gas: spray.
    const spray = Math.min(110, 7000 * Math.max(0, reading.valveFlow));
    for (let n = due(41, spray, seconds); n > 0; n--) {
      const bubble = random() < 0.45 + reading.flash.vapour;
      add({
        kind: bubble ? grainKinds.bubble : grainKinds.droplet,
        along: 12,
        off: 0.3 * (2 * random() - 1),
        vx: 2 * random() - 1,
        size: 1.5,
        full: bubble ? 3 + 5 * random() : 2 + 3 * random(),
        life: 1.1 + 0.5 * random(),
        celsius: evaporator.boiling,
      });
    }
    // Liquid on its way into the compressor.
    if (speed > 0) {
      for (let n = due(42, 90 * reading.liquidDrawn, seconds); n > 0; n--) {
        add({
          kind: grainKinds.droplet,
          along: evaporatorEnd + 4,
          off: 1.4 * random() - 0.7,
          size: 3 + 4 * random(),
          life: 9,
          celsius: evaporator.boiling,
        });
      }
    }
  }

  function move(grain: Grain, reading: HeatPumpReading, seconds: number): boolean {
    grain.age += seconds;
    if (grain.age > grain.life) {
      return false;
    }
    if (grain.along >= 0) {
      const inside = coilOf(grain.along),
        state = stateAt(grain.along, reading),
        flow =
          grain.along < pressed && grain.along > evaporatorStart ? reading.compressorFlow : reading.valveFlow,
        spray = grain.kind !== grainKinds.gas && grain.along < evaporatorStart,
        speed = spray
          ? 150 + 260 * Math.exp(-3 * grain.age)
          : Math.max(-700, Math.min(700, ((inside ? 3e5 : 4.5e5) * flow) / Math.max(2, state.density)));
      grain.along += speed * seconds;
      if (spray) {
        // It fans out behind the narrow gap.
        grain.off += (0.8 * grain.vx - grain.off) * Math.min(1, 5 * seconds);
        grain.size += (grain.full - grain.size) * Math.min(1, 5 * seconds);
      }
      if (
        Math.abs(grain.along - pressed) < 64 ||
        grain.along >= loop ||
        (grain.along > evaporatorStart + 20 && grain.kind !== grainKinds.gas && grain.along < evaporatorEnd)
      ) {
        return false;
      }
      const { x, y, wayX, wayY } = onLoop(grain.along),
        share = inside ? 1 - liquidShare(state.vapour) : 1;
      if (share < 0.04) {
        return false;
      }
      const half = inside ? coil.half * share - 4 : (grain.along > pressed ? pipe.high : pipe.low) - 4,
        middle = inside ? inside - coil.half * (1 - share) : y;
      grain.x = x - wayY * grain.off * (inside ? 0 : half);
      grain.y = inside ? middle + grain.off * half : middle + wayX * grain.off * half;
      const length = grain.kind === grainKinds.gas ? 0.045 * speed : 0;
      grain.vx = grain.kind === grainKinds.gas ? wayX * length : grain.vx;
      grain.vy = grain.kind === grainKinds.gas ? wayY * length : 0;
      return true;
    }
    if (grain.kind === grainKinds.bubble) {
      const surface =
        cold + coil.half - 2 * coil.half * liquidShare(inCoil(reading.evaporator, grain.x).vapour);
      grain.size += (grain.full - grain.size) * Math.min(1, 1.5 * seconds);
      // It holds on until it has half its size.
      const loose = grain.size > 0.45 * grain.full;
      grain.vy += ((loose ? -26 - 3.4 * grain.size : 0) - grain.vy) * Math.min(1, 5 * seconds);
      grain.x += (loose ? 18 + 14 * Math.sin(7 * grain.age + grain.full * 9) : 3) * seconds;
      grain.y = Math.min(cold + coil.half - 0.7 * grain.size, grain.y + grain.vy * seconds);
      if (grain.y - 0.5 * grain.size < surface) {
        // It bursts at the surface.
        grain.life = Math.min(grain.life, grain.age + 0.12);
        grain.y = surface + 0.5 * grain.size;
      }
      return grain.x < coil.right - 8;
    }
    const surface = warm + coil.half - 2 * coil.half * liquidShare(inCoil(reading.condenser, grain.x).vapour);
    grain.size += (grain.full - grain.size) * Math.min(1, 1.6 * seconds);
    // It sticks until it is heavy enough, then runs down, the faster the larger it is.
    grain.vy += ((grain.size > 0.8 * grain.full ? 14 * grain.size : 0) - grain.vy) * Math.min(1, 3 * seconds);
    grain.y += grain.vy * seconds;
    return grain.y < surface - 1;
  }

  return {
    grains,
    count: () => live.length,
    turn: () => turn,
    waves: () => waves,
    heat: () => heat,
    drop: () => drop,
    advance(reading, speed, seconds) {
      turn = (turn + (speed / slowed) * seconds) % 1;
      waves += seconds * (0.5 + Math.min(2, Math.max(0, reading.heatIn) / 3));
      heat += seconds;
      moveDrop(reading, speed, seconds);
      born(reading, speed, seconds);
      live = live.filter((grain) => move(grain, reading, seconds));
      live.forEach((grain, k) => {
        const left = grain.life - grain.age,
          seen =
            grain.kind === grainKinds.gas
              ? Math.min(1, 6 * grain.age, 4 * left)
              : Math.min(1, 8 * grain.age, 9 * left);
        grains.set(
          [
            grain.x,
            grain.y,
            grain.kind === grainKinds.bubble ? 0 : grain.vx,
            grain.kind === grainKinds.bubble ? 0 : grain.vy,
            grain.size,
            grain.kind,
            grain.celsius,
            seen,
          ],
          grainFloats * k,
        );
      });
    },
  };
}
