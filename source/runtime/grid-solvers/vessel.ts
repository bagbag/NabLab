import type { CompositionFrame } from '../../composition';
import lbmWgsl from '../../fields/grid-lbm.wgsl?raw';
import vesselWgsl from '../../fields/grid-vessel.wgsl?raw';
import nacaWgsl from '../../fields/naca-wing.wgsl?raw';
import { gridCellAxes, type GridDefinition } from '../../model/grid-field';
import type { ViewPoint } from '../../model/view-transform';
import type { FieldVessel } from '../field-vessel';
import { gridParticlesWgsl } from '../grid-particles';
import type { CrankState, GridAdapter, GridSolverRecord } from '../grid-webgpu';

/** Lattice steps per scene second: at half a turn a second the rod then moves 0.02 nodes a step on 128 nodes, and water holds. */
const stepsPerSecond = 6000;
/** The bowl's radius in nodes: solid nodes stay around it. */
const bowlNodes = ({ size, extent }: GridDefinition) =>
  (Math.min(extent.width, extent.height) * size) / 2 - 4;
/** The bowl's radius in world units. */
export const bowlRadius = (definition: GridDefinition) => bowlNodes(definition) / definition.size;

const water = 8.7e-5,
  syrup = 0.175;
/** What draws a bowl as it stands, given where its grid stands. */
export function vesselPicture(
  { definition, nodes, crank, inspect }: GridAdapter,
  world: CompositionFrame,
  frame: ViewPoint,
): FieldVessel | undefined {
  const { points, rodRadius, rodArm, viscosity } = definition.params,
    buffer = inspect().particles,
    bowl = bowlNodes(definition);
  return (
    buffer &&
    crank && {
      buffer,
      count: points,
      ...gridCellAxes({ grid: definition, frame }, world),
      nodes,
      bowl,
      rod: rodRadius * bowl,
      arm: rodArm * bowl,
      angle: crankAngle(crank),
      thick: Math.log(viscosity / water) / Math.log(syrup / water),
    }
  );
}

/** The crank never turns faster, in turns a second. */
const topSpeed = 0.5;
/** How hard it goes after what it is asked, per second, and its largest gain in turns a second, per second. */
const haste = 10,
  gain = 12;
/** The seconds of the turn it makes by itself: out, a pause, and back. */
const alone = { turn: 5, pause: 1 } as const;
const aloneEnd = 2 * alone.turn + alone.pause + 1;

const smooth = (share: number) => {
  const s = Math.max(0, Math.min(1, share));
  return s * s * (3 - 2 * s);
};
const turnsAlone = (t: number) =>
  smooth(t / alone.turn) - smooth((t - alone.turn - alone.pause) / alone.turn);

/** The rod's angle in the room, in radians. */
const crankAngle = ({ base, turns }: CrankState) => 2 * Math.PI * ((base + turns) % 1);

export const startCrank = ({ params }: GridDefinition): CrankState => ({
  turns: 0,
  speed: 0,
  base: 0,
  alone: undefined,
  asked: params.turns,
  drops: params.drops,
});

/** The crank `seconds` later: it eases after the turns asked, or after the ones it makes by itself until a hand asks for others. */
export function followCrank(state: CrankState, { params }: GridDefinition, seconds: number): CrankState {
  const fresh = params.drops !== state.drops,
    touched = fresh || params.turns !== state.asked;
  let { turns, speed, base } = state,
    clock = touched ? undefined : state.alone;
  if (fresh) {
    base += turns;
    turns = 0;
  }
  if (seconds > 0) {
    clock = clock === undefined || clock > aloneEnd ? undefined : clock + seconds;
    const away = params.turns + (clock === undefined ? 0 : turnsAlone(clock)) - turns,
      wanted = Math.max(-topSpeed, Math.min(topSpeed, haste * away)),
      before = speed;
    speed += Math.max(-gain * seconds, Math.min(gain * seconds, wanted - speed));
    // The speed runs evenly to its next value, as the flow's steps take it.
    turns += (seconds * (before + speed)) / 2;
  }
  return { turns, speed, base, alone: clock, asked: params.turns, drops: params.drops };
}

/** One turn on from where it stands, and back. */
export const turnAndBack = (state: CrankState): CrankState => ({ ...state, alone: 0 });

export const vesselSolver: GridSolverRecord = {
  wgsl: `const LBM_VESSEL = true;\nconst LBM_AIR = false;\nconst LBM_CROWN = false;\n${gridParticlesWgsl}\n${nacaWgsl}\n${lbmWgsl}\n${vesselWgsl}`,
  components: 9,
  // The flow the dye reads, now and an advance before.
  planes: 4,
  slice: () => 1 / stepsPerSecond,
  pack: (definition) => {
    const { viscosity, smagorinsky, rodRadius, rodArm } = definition.params,
      bowl = bowlNodes(definition);
    return new Float32Array([
      0.5 + (3 * viscosity * definition.size ** 2) / stepsPerSecond,
      18 * Math.SQRT2 * smagorinsky ** 2,
      0,
      stepsPerSecond / definition.size,
      stepsPerSecond,
      0,
      0,
      0,
      bowl,
      rodRadius * bowl,
      rodArm * bowl,
    ]);
  },
  crank: {
    start: startCrank,
    follow: followCrank,
    turn: turnAndBack,
    at: 11,
    write(before, after, slices) {
      const lattice = (2 * Math.PI) / stepsPerSecond;
      return [
        crankAngle(after),
        lattice * before.speed,
        slices ? (lattice * (after.speed - before.speed)) / slices : 0,
        slices,
        Number(after.drops !== before.drops),
      ];
    },
  },
  medium: [],
  entries: {
    step: 'lbm_step',
    poke: 'lbm_poke',
    output: 'vessel_output',
    init: 'vessel_init',
    extra: ['vessel_flow', 'vessel_dye'],
  },
  publish: ['vessel_flow', 'vessel_dye'],
  particles: {
    count: ({ params }) => params.points,
    // Nothing deposits momentum.
    speed: () => 1,
    perParticle: ['vessel_init', 'vessel_dye'],
  },
  // A bowl takes no poke: the hand turns the crank.
  poke: () => [],
};
