import type { CompositionFrame } from '../../composition';
import crystalWgsl from '../../fields/grid-crystal.wgsl?raw';
import pistonWgsl from '../../fields/grid-piston.wgsl?raw';
import { gridCellAxes, type GridDefinition } from '../../model/grid-field';
import { pistonStep, pistonWeight } from '../../model/piston';
import {
  argon,
  glassTemperature,
  isUnder,
  leastLength,
  pistonAsked,
  pistonRoom,
  pistonShell,
} from '../../model/piston-scene';
import type { ViewPoint } from '../../model/view-transform';
import type { FieldPiston } from '../field-piston';
import { gridParticlesWgsl, particleSort } from '../grid-particles';
import type { GridAdapter, GridSolverRecord } from '../grid-webgpu';

/** Steps of an atom from one sorting to the next, which is one slice. */
const stepsPerSlice = 5,
  sliceTime = stepsPerSlice * pistonStep;
/** How fast an atom takes the glass's temperature, per τ (set): slower, and a push by hand already heats the vapour. */
const glassRate = 0.5;

/** What the chip last found: the pressure over one advance, and the atoms' temperature, liquid share and heat taken in. */
export type PistonHeard = Readonly<{ pressure: number; temperature: number; liquid: number; heat: number }>;
/** The piston in atom sizes and τ, the pressure on it now, and what the gauges show, evened out. */
export type PistonState = Readonly<{
  length: number;
  /** Outward positive. */
  speed: number;
  pressure: number;
  /** τ since the start. */
  age: number;
  /** How far the cooler has frosted the glass over it, 0 to 1; drawn only. */
  frost: number;
  shown: PistonHeard | undefined;
}>;

/** The hand's limits: the fastest way in or out, how soon it is reached, and the pressure it cannot push against (set). */
export const pistonHand = { speed: 0.6, haste: 0.2, gain: 0.1, most: 0.12 } as const;
/**
 * The piston nobody holds (set): the air's pressure outside, the friction of its rings as a pressure, how fast it goes for
 * each unit of pressure past both, its fastest, and the τ it waits at the start, until the atoms have found their places.
 */
const free = { air: 0.0185, friction: 0.0035, ease: 40, speed: 0.5, wait: 90 } as const;
/** Seconds over which the pushes on the piston and the gauges are evened out, and in which frost grows and goes. */
const easing = { force: 0.08, gauge: 0.4, frost: 1.2 } as const;

export const startPiston = (definition: GridDefinition): PistonState => ({
  length: pistonAsked(definition),
  speed: 0,
  pressure: free.air,
  age: 0,
  frost: 0,
  shown: undefined,
});

/** How fast the hand moves the piston towards where it is, against the atoms' push, which slows, stops and returns it. */
function handSpeed(away: number, pressure: number, time: number) {
  const { speed, haste, most } = pistonHand,
    // Gentle near the limit: the chip's answer comes a few frames late.
    inward = pressure < most / 2 ? speed : 0.3 * (1 - pressure / most);
  // No faster than reaches the place within this time.
  return Math.max(-inward, Math.min(speed, away * Math.min(haste, 1 / time)));
}
/** How fast the atoms and the air outside move the piston. */
function freeSpeed(pressure: number) {
  const past = pressure - free.air,
    push = Math.sign(past) * Math.max(0, Math.abs(past) - free.friction);
  return Math.max(-free.speed, Math.min(free.speed, push * free.ease));
}

/** The piston `seconds` later, in the hand or moved by the atoms alone. */
export function followPiston(
  state: PistonState,
  definition: GridDefinition,
  seconds: number,
  heard?: PistonHeard,
): PistonState {
  const { pace, held, cooler } = definition.params,
    time = seconds * pace;
  if (time <= 0) {
    return state;
  }
  const toward = (from: number, to: number, settling: number) =>
      to + (from - to) * Math.exp(-seconds / settling),
    pressure = toward(state.pressure, heard?.pressure ?? free.air, easing.force),
    wanted = held
      ? handSpeed(pistonAsked(definition) - state.length, pressure, time)
      : state.age < free.wait
        ? 0
        : freeSpeed(pressure),
    { gain } = pistonHand,
    speed = state.speed + Math.max(-gain * time, Math.min(gain * time, wanted - state.speed)),
    length = Math.max(leastLength, Math.min(pistonRoom(definition).longest, state.length + speed * time)),
    { shown } = state;
  return {
    length,
    speed: (length - state.length) / time,
    pressure,
    age: state.age + time,
    frost: toward(state.frost, isUnder(definition, cooler) ? 1 : 0, easing.frost),
    shown: heard && {
      pressure: toward(shown?.pressure ?? heard.pressure, heard.pressure, easing.gauge),
      temperature: toward(shown?.temperature ?? heard.temperature, heard.temperature, easing.gauge),
      liquid: toward(shown?.liquid ?? heard.liquid, heard.liquid, easing.gauge),
      heat: heard.heat,
    },
  };
}

/** What draws a cylinder as it stands, given where its grid stands. */
export function pistonPicture(
  { definition, piston, atoms, since }: GridAdapter,
  world: CompositionFrame,
  frame: ViewPoint,
): FieldPiston | undefined {
  const { sigma, height, longest } = pistonRoom(definition),
    { origin, column, row } = gridCellAxes({ grid: definition, frame }, world),
    first = sigma * pistonShell;
  return (
    piston &&
    atoms && {
      buffer: atoms.buffer,
      count: atoms.count,
      origin: {
        x: origin.x + first * (column.x + row.x),
        y: origin.y + first * (column.y + row.y),
      },
      along: { x: sigma * column.x, y: sigma * column.y },
      down: { x: sigma * row.x, y: sigma * row.y },
      sigma,
      first,
      behind: atoms.behind,
      height,
      longest,
      length: piston.length,
      heater: definition.params.heater,
      cooler: definition.params.cooler,
      frost: piston.frost,
      bar: argon.bar * (piston.shown?.pressure ?? piston.pressure),
      time: since,
    }
  );
}

export const pistonSolver: GridSolverRecord = {
  wgsl: `${gridParticlesWgsl}\n${crystalWgsl}\n${pistonWgsl}`,
  components: 1,
  // The first plane ends in the gauges' words; the others hold each atom's share of the pressure over an advance.
  planes: 3,
  slice: (definition) => sliceTime / definition.params.pace,
  pack: (definition) => {
    return new Float32Array([
      pistonRoom(definition).sigma,
      pistonStep,
      definition.params.exchange ? glassRate : 0,
      glassTemperature(definition),
      pistonRoom(definition).height,
      pistonWeight,
    ]);
  },
  piston: {
    start: startPiston,
    follow: followPiston,
    at: 8,
    // Where it stood, what it goes in a slice, its speed, the steps of this advance, and where it stands.
    write: (before, after, slices) => [
      before.length,
      slices ? (after.length - before.length) / slices : 0,
      after.speed,
      slices * stepsPerSlice,
      after.length,
    ],
  },
  medium: [],
  entries: {
    step: 'piston_drift',
    poke: 'crystal_poke',
    output: 'piston_output',
    init: 'piston_init',
    extra: ['piston_force', 'piston_gauge', 'piston_publish'],
  },
  sequence: () => [
    particleSort,
    ...Array.from({ length: stepsPerSlice }, () => ['piston_drift', 'piston_force']).flat(),
  ],
  groups: (entry) => (entry === 'piston_gauge' ? [1, 1] : undefined),
  publish: [particleSort, 'piston_gauge', 'piston_publish'],
  particles: {
    count: ({ params }) => params.count,
    // Nothing deposits momentum.
    speed: () => 1,
    perParticle: ['piston_init', 'crystal_poke', 'piston_drift', 'piston_force'],
    radius: (definition) => pistonShell * pistonRoom(definition).sigma,
    travel: (definition) => sliceTime * pistonRoom(definition).sigma,
  },
  // A cylinder takes no poke: the hand moves the piston.
  poke: () => [],
};
