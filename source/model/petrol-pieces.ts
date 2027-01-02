import { turboStart, type MachineName, type TurboBuilt } from './engine-machine';
import type { ExhaustShape } from './exhaust-line';
import { layHotBulb } from './hot-bulb-parts';
import { layBoost } from './petrol-boost-parts';
import {
  engineShapes,
  exhaustSeen,
  layDrive,
  layPetrol,
  withCamshaft,
  withExhaust,
  withTurbo,
  type EngineShape,
} from './petrol-parts';
import type { PetrolShown } from './petrol-shown';
import { layWalls } from './petrol-walls';
import type { Camshaft } from './valve-train';
import { layWankel } from './wankel-parts';

/** Which engine stands on the bench, and all that one sets of it that gives its metal another shape. */
export type PetrolBuild = Readonly<{
  machine: MachineName;
  kind: EngineShape['kind'];
  boost: EngineShape['boost'];
  camshaft: Camshaft;
  exhaust: ExhaustShape;
  /** Its turbo as one has built it. */
  turbo: TurboBuilt;
  gap: number;
  flywheel: number;
}>;
export const petrolBuild = (shown: PetrolShown): PetrolBuild => ({
  machine: shown.machine,
  kind: shown.rotary ? 'wankel' : shown.bulb ? 'bulb' : shown.diesel ? 'diesel' : shown.carburettor ? 'carburettor' : shown.direct ? 'direct' : 'petrol', // prettier-ignore
  boost: shown.boost?.kind ?? 'none',
  camshaft: shown.camshaft,
  exhaust: shown.exhaustPipes,
  turbo: shown.boost?.built ?? turboStart,
  gap: shown.gap,
  flywheel: shown.flywheel,
});
/** Which engine it is, whatever its pipes and its turbo measure. */
export const engineKey = ({ machine, kind, boost }: PetrolBuild) => `${machine} ${kind} ${boost}`;
export const buildShape = ({ machine, kind, boost, camshaft, exhaust, turbo }: PetrolBuild): EngineShape =>
  withTurbo(withCamshaft(withExhaust({ ...engineShapes[machine][kind], boost }, exhaust), camshaft), turbo);
/** What of its exhaust and its turbo's sizes one sees. */
const sized = ({ exhaust, boost, turbo }: PetrolBuild) =>
  `${exhaustSeen(exhaust, boost)} ${boost === 'turbo' ? `${turbo.wheels} ${turbo.nozzle}` : ''}`;

/** All that takes long to work out of an engine before it can be drawn. Each says what it depends on (`by`): while that
 * stays the same, so does the piece. */
export const petrolPieces = {
  /** The still walls round its gas. */
  walls: {
    by: (one: PetrolBuild) => `${engineKey(one)} ${sized(one)}`,
    lay: (one: PetrolBuild) => layWalls(buildShape(one)),
  },
  /** The engine itself as solid bodies. */
  engine: {
    by: (one: PetrolBuild) => `${engineKey(one)} ${one.camshaft} ${one.exhaust.width}`,
    lay: (one: PetrolBuild) =>
      (one.kind === 'bulb' ? layHotBulb : one.kind === 'wankel' ? layWankel : layPetrol)(buildShape(one)),
  },
  /** The exhaust beyond its cut and what boosts the engine, which hang from the head; the two-stroke and the Wankel have
   * their own exhaust. (Of a turbo the airbox is not drawn: between compressor and engine is no room for it.) */
  beside: {
    by: (one: PetrolBuild) =>
      `${engineKey(one)} ${sized(one)} ${one.boost === 'turbo' ? `${one.turbo.liftOff} ${one.turbo.gatePipe}` : ''} ${one.boost === 'none' ? '' : one.gap}`,
    lay: (one: PetrolBuild) =>
      one.kind === 'bulb' || (one.kind === 'wankel' && one.boost === 'none')
        ? undefined
        : layBoost(buildShape(one), one.boost, one.gap),
  },
  /** The flywheel, the belt and the dynamo's pulley. */
  drive: {
    by: (one: PetrolBuild) => `${one.machine} ${one.kind} ${one.flywheel}`,
    lay: (one: PetrolBuild) => layDrive(buildShape(one), one.flywheel),
  },
} as const;
export type PetrolPieceName = keyof typeof petrolPieces;
export type PetrolPiece<Name extends PetrolPieceName> = ReturnType<(typeof petrolPieces)[Name]['lay']>;
