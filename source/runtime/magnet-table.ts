import {
  composeCompositionFrames,
  identityCompositionFrame,
  inverseCompositionFrame,
  type CompositionFrame,
} from '../composition';
import {
  sceneGrids,
  type FieldDocument,
  type FieldObjectDefinition,
  type GridFieldObject,
} from '../model/field-document';
import { gridCellTransform, gridLattice } from '../model/grid-field';
import type { KnockAt, KnockedOn } from '../model/knock-sound';
import { brakeTrack } from '../model/magnet-scenes';
import type { ObjectAppearance } from '../model/scene-presentation';
import { barMagnetField, ironPulls, magnetPulls, push, type Iron, type Pull } from './magnet-forces';
import type { SpatialRuntimeState } from './spatial-state';

/** Something on a magnet table, in table units: the sheet is 2 high with its middle at 0, y down as the grid lies. */
export type MagnetPiece = {
  readonly id: string;
  readonly kind: (typeof kinds)[number];
  x: number;
  y: number;
  /** A magnet's north end lies along local +x. */
  rotation: number;
  readonly halfX: number;
  readonly halfY: number;
  /** The field a magnet would have if it were endlessly long; the conductivity of a strip, times mu0. */
  readonly strength: number;
};

/** What fields/magnet-table.wgsl holds. */
export const magnetPieceLimit = 32;
const headerWords = 4,
  pieceWords = 8;
export const magnetTableBytes = 4 * (headerWords + pieceWords * magnetPieceLimit);
const kinds = ['magnet', 'disc', 'bar', 'compass', 'plastic', 'aluminium', 'copper'] as const;
/** What the strips are made of, and how well that conducts against copper. */
const conducts = { plastic: 0, aluminium: 0.63, copper: 1 } as const;
export type StripMaterial = keyof typeof conducts;
const materialOf = (appearance: ObjectAppearance | undefined) =>
  appearance?.endsWith('-strip') ? (appearance.slice(0, -'-strip'.length) as StripMaterial) : undefined;
/** The first word of piece `k`. */
export const magnetPieceWord = (k: number) => headerWords + pieceWords * k;
/** Whether a grid is a magnet table or a brake, whose pieces this file moves. */
export const onMagnets = ({ grid }: GridFieldObject) => grid.solver === 'magnets' || grid.solver === 'brake';

/** World to table units and back, as the linear part's scale and turn and the sheet's middle. */
function sheet(node: GridFieldObject, world: CompositionFrame) {
  const [a, b, c, d, e, f] = gridCellTransform(node, world),
    { nx, ny } = gridLattice(node.grid, node.frame),
    unit = 2 / ny;
  const determinant = a * e - b * d;
  return {
    halfWidth: nx / ny,
    scale: unit * Math.hypot(a, d),
    turn: Math.atan2(d, a),
    toTable: (x: number, y: number) => ({
      x: unit * (a * x + b * y + c - (nx - 1) / 2),
      y: unit * (d * x + e * y + f - (ny - 1) / 2),
    }),
    toWorld: (x: number, y: number) => {
      const u = x / unit + (nx - 1) / 2 - c,
        v = y / unit + (ny - 1) / 2 - f;
      return { x: (e * u - b * v) / determinant, y: (a * v - d * u) / determinant };
    },
  };
}

/** The group bound as a magnet table's pieces, with everything above it switched on. */
export function magnetPieces(
  document: FieldDocument,
  node: GridFieldObject,
  frames: ReadonlyMap<string, CompositionFrame>,
): MagnetPiece[] {
  const { toTable, scale, turn } = sheet(node, frames.get(node.id)!),
    pieces: MagnetPiece[] = [];
  const visit = (object: FieldObjectDefinition, bound: boolean, gain: number): void => {
    if (!object.enabled) {
      return;
    }
    bound ||= object.id === node.grid.inputs.pieces?.object;
    if (object.kind === 'group') {
      const strength = object.aggregate?.kind === 'scalar' ? gain * object.aggregate.gain : gain;
      object.children.forEach((child) => visit(child, bound, bound ? strength : 1));
    } else if (bound && object.kind === 'field' && object.producer.kind === 'shape') {
      const { x, y, size, rotation } = frames.get(object.id)!,
        half = size * scale,
        material = materialOf(object.appearance);
      pieces.push({
        id: object.id,
        kind:
          object.appearance === 'bar-magnet'
            ? 'magnet'
            : object.appearance === 'compass'
              ? 'compass'
              : (material ?? (object.producer.shape === 'circle' ? 'disc' : 'bar')),
        ...toTable(x, y),
        rotation: rotation + turn,
        halfX: object.producer.shape === 'circle' ? half : half * object.producer.aspect,
        halfY: half,
        strength: material ? conducts[material] * (node.grid.params.conductivity ?? 0) : gain * object.gain,
      });
    }
  };
  visit(document.root, false, 1);
  return pieces.slice(0, magnetPieceLimit);
}

export function packMagnetTable(pieces: readonly MagnetPiece[], permeability = 1): Float32Array<ArrayBuffer> {
  const words = new Float32Array(magnetTableBytes / 4);
  new Uint32Array(words.buffer, 0, 1)[0] = pieces.length;
  words[1] = permeability;
  words[3] = Number(pieces.some(({ kind }) => kind in conducts));
  pieces.forEach(({ x, y, rotation, halfX, halfY, strength, kind }, k) =>
    words.set(
      [x, y, Math.cos(rotation), Math.sin(rotation), halfX, halfY, strength, kinds.indexOf(kind)],
      magnetPieceWord(k),
    ),
  );
  return words;
}

// How the pieces move, in table units and scene seconds; a magnet's mass is 1, that of the scene's iron bar 0.3.
// Chosen so that two magnets at Strength 1 find each other from about half a magnet's length and meet within a third of a
// second.
const /** What it takes to start a magnet sliding or turning, and what slows it once it moves. */
  stick = 4,
  slide = 2.5,
  drag = 2.5,
  grip = 0.35,
  ironWeight = 0.3 / 0.072,
  /** How stiffly the hand holds a piece that touches another, a second: one it takes along, one it pulls off. */
  hold = 60,
  tug = 18,
  /** What clings comes off when the hand is this far ahead, however strong the magnet. */
  tear = 0.25,
  /** How fast a piece that has come off is back in the hand. */
  snap = 8,
  /** Pieces this close touch. */
  touch = 0.008,
  fastest = 5,
  step = 1 / 500,
  /** Overlap that is left alone, so that touching pieces lie still. */
  slack = 0.002;
/** The first magnet's own slow swing after a Restart: its seconds and how far it turns. */
const swing = { seconds: 11, angle: -1.9 } as const;
const swingAt = (time: number) =>
  time < swing.seconds ? swing.angle * Math.sin((Math.PI * time) / swing.seconds) ** 2 : 0;

type Pose = Readonly<{ x: number; y: number; rotation: number }>;
type Hand = { from: Pose; at: Pose; readonly left: Pose; readonly speed: Pull };
/** How the pieces of one table move, kept from frame to frame. */
export type MagnetMotion = {
  readonly speeds: Map<string, Pull>;
  /** What the hand holds: where the hand was at the last step and is now, where the piece was left, and its speed. */
  readonly hands: Map<string, Hand>;
  /** Where every piece was left. */
  readonly left: Map<string, Pose>;
  /** Magnets that what the hand took hold of clung to: they stay where they are, as if the other hand held them. */
  readonly pinned: Set<string>;
  /** The iron as last magnetised, the pulls that gave, and where the pieces were. */
  readonly irons: Map<string, Iron>;
  /** Pairs that touch, with the seconds since they last did. */
  readonly touched: Map<string, number>;
  pulls: Readonly<{ at: readonly Pose[]; on: readonly Pull[] }> | undefined;
  /** The pieces and hands with which nothing moved; until they change, nothing will. */
  resting: string;
  /** Where the pieces were `since` seconds ago; none has gone further than `still.distance` from there. */
  from: readonly Pose[];
  since: number;
};
export const magnetsAtRest = (): MagnetMotion => ({
  speeds: new Map(),
  hands: new Map(),
  left: new Map(),
  pinned: new Set(),
  irons: new Map(),
  touched: new Map(),
  pulls: undefined,
  resting: '',
  from: [],
  since: 0,
});
const poseOf = ({ x, y, rotation }: MagnetPiece): Pose => ({ x, y, rotation });
const still = { distance: 0.004, seconds: 0.35 } as const;
type Contact = { x: number; y: number; nx: number; ny: number; depth: number };
type Outline = Readonly<{
  x: number;
  y: number;
  halfX: number;
  halfY: number;
  cos: number;
  sin: number;
  round: boolean;
}>;

const outline = ({ x, y, rotation, halfX, halfY, kind }: MagnetPiece, wider = 0): Outline => ({
  x,
  y,
  halfX: halfX + wider,
  halfY: halfY + wider,
  cos: Math.cos(rotation),
  sin: Math.sin(rotation),
  round: kind === 'disc' || kind === 'compass',
});
const corners = ({ x, y, halfX, halfY, cos, sin }: Outline) =>
  [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ].map(([i, j]) => [x + i * halfX * cos - j * halfY * sin, y + i * halfX * sin + j * halfY * cos]);

/** Where a disc overlaps anything: one point, with the normal from the disc outwards. */
function touchingDisc(disc: Outline, other: Outline): Contact[] {
  const dx = disc.x - other.x,
    dy = disc.y - other.y,
    u = dx * other.cos + dy * other.sin,
    v = dy * other.cos - dx * other.sin,
    // The nearest point of the other one; from inside a box, on its nearest side.
    side = other.halfX - Math.abs(u) < other.halfY - Math.abs(v),
    inside = Math.abs(u) < other.halfX && Math.abs(v) < other.halfY,
    clamp = (value: number, half: number, out: boolean) =>
      inside && out ? Math.sign(value || 1) * half : Math.max(-half, Math.min(half, value)),
    far = Math.hypot(dx, dy) || 1e-9,
    [p, q] = other.round
      ? [(u / far) * other.halfX, (v / far) * other.halfX]
      : [clamp(u, other.halfX, side), clamp(v, other.halfY, !side)],
    within = other.round ? far < other.halfX : inside,
    apart = Math.hypot(u - p, v - q) || 1e-9,
    sign = within ? 1 : -1,
    depth = disc.halfX + sign * apart;
  if (depth <= 0) {
    return [];
  }
  const [nu, nv] = [(sign * (u - p)) / apart, (sign * (v - q)) / apart];
  return [
    {
      x: other.x + p * other.cos - q * other.sin,
      y: other.y + p * other.sin + q * other.cos,
      nx: nu * other.cos - nv * other.sin,
      ny: nu * other.sin + nv * other.cos,
      depth,
    },
  ];
}

/** Where two pieces overlap: up to two points, with the normal from `a` to `b` (separating axes, then clipping). */
function touching(a: Outline, b: Outline): Contact[] {
  if (a.round) {
    return touchingDisc(a, b);
  }
  if (b.round) {
    return touchingDisc(b, a).map((contact) => ({ ...contact, nx: -contact.nx, ny: -contact.ny }));
  }
  let best = { depth: Infinity, nx: 0, ny: 0, face: a, other: b, flip: 1, half: 0, side: 0 };
  for (const [face, other, flip] of [
    [a, b, 1],
    [b, a, -1],
  ] as const) {
    for (const [ax, ay, half, side] of [
      [face.cos, face.sin, face.halfX, face.halfY],
      [-face.sin, face.cos, face.halfY, face.halfX],
    ] as const) {
      const dx = other.x - face.x,
        dy = other.y - face.y,
        apart = dx * ax + dy * ay,
        reach =
          other.halfX * Math.abs(other.cos * ax + other.sin * ay) +
          other.halfY * Math.abs(other.cos * ay - other.sin * ax),
        depth = half + reach - Math.abs(apart),
        sign = Math.sign(apart) || 1;
      if (depth <= 0) {
        return [];
      }
      // Prefer the earlier axis when two are as good, or a flush contact would flicker between them.
      if (depth < best.depth - 1e-4) {
        best = { depth, nx: sign * ax, ny: sign * ay, face, other, flip, half, side };
      }
    }
  }
  const { nx, ny, face, other, flip, half, side } = best,
    points = corners(other);
  // The edge of the other box that faces this one most squarely, cut to this face's width.
  let edge = 0,
    facing = Infinity;
  points.forEach(([x, y], k) => {
    const [x2, y2] = points[(k + 1) % 4],
      middle = (x + x2) * nx + (y + y2) * ny;
    if (middle < facing) {
      facing = middle;
      edge = k;
    }
  });
  let ends = [points[edge], points[(edge + 1) % 4]].map(([x, y]) => ({
    t: (y - face.y) * nx - (x - face.x) * ny,
    d: (x - face.x) * nx + (y - face.y) * ny,
  }));
  for (const sign of [1, -1]) {
    const [p, q] = ends,
      over = [p, q].map(({ t }) => sign * t - side);
    if (over[0] > 0 && over[1] > 0) {
      return [];
    }
    if (over[0] > 0 || over[1] > 0) {
      const share = over[0] / (over[0] - over[1]),
        cut = { t: p.t + share * (q.t - p.t), d: p.d + share * (q.d - p.d) };
      ends = over[0] > 0 ? [cut, q] : [p, cut];
    }
  }
  return ends
    .filter(({ d }) => d < half)
    .map(({ t, d }) => ({
      x: face.x + d * nx - t * ny,
      y: face.y + d * ny + t * nx,
      nx: flip * nx,
      ny: flip * ny,
      depth: half - d,
    }));
}

/** Moves a piece that has left the sheet back onto it, and stops it there. */
function keepOnSheet(piece: MagnetPiece, halfWidth: number, speed?: Pull): void {
  const { round, ...shape } = outline(piece);
  const reach = round
    ? [piece.halfX, piece.halfX]
    : corners({ ...shape, round }).reduce(
        (most, [x, y]) => [
          Math.max(most[0], Math.abs(x - piece.x)),
          Math.max(most[1], Math.abs(y - piece.y)),
        ],
        [0, 0],
      );
  const room = [halfWidth - reach[0] - 0.02, 1 - reach[1] - 0.02].map((value) => Math.max(0, value));
  const x = Math.max(-room[0], Math.min(room[0], piece.x)),
    y = Math.max(-room[1], Math.min(room[1], piece.y));
  if (speed && x !== piece.x) {
    speed.x = 0;
  }
  if (speed && y !== piece.y) {
    speed.y = 0;
  }
  piece.x = x;
  piece.y = y;
}

/**
 * Takes an edit of what the hand holds as the hand's own step, and puts the piece back where it was left: `slideMagnets`
 * moves it on from there.
 */
function followHand(
  pieces: readonly MagnetPiece[],
  { hands, left }: MagnetMotion,
  held: readonly string[],
): void {
  for (const id of hands.keys()) {
    if (!held.includes(id)) {
      hands.delete(id);
    }
  }
  for (const piece of pieces.filter(({ id, kind }) => held.includes(id) && kind !== 'compass')) {
    const now = poseOf(piece),
      last = left.get(piece.id) ?? now,
      hand = hands.get(piece.id) ?? { from: last, at: last, left: last, speed: { x: 0, y: 0, turn: 0 } },
      gone = {
        x: now.x - hand.left.x,
        y: now.y - hand.left.y,
        rotation: now.rotation - hand.left.rotation,
      };
    // Less is the rounding of world coordinates.
    if (Math.hypot(gone.x, gone.y, gone.rotation) > 1e-9) {
      hand.at = { x: hand.at.x + gone.x, y: hand.at.y + gone.y, rotation: hand.at.rotation + gone.rotation };
      Object.assign(piece, hand.left);
    }
    hands.set(piece.id, hand);
  }
}

/** Two pieces that knocked together, or one that hit the floor: seconds after the frame before, where, and the energy lost. */
type Hit = Readonly<{ after: number; x: number; energy: number; on: KnockedOn }>;
/** Slower than this, in table units a second, nothing knocks; apart for so many seconds, two pieces can knock again. */
const knocks = { speed: 0.25, apart: 0.08 } as const;

/**
 * Magnets and iron let go near each other turn, jump together and lie still; like poles push off. Table friction holds
 * everything else where it is. Compasses and what is `fixed` stand still, and nothing passes through them.
 *
 * A `held` piece goes where the hand does, with the iron that clings to it. A magnet it clings to stays where it is: the
 * piece does not budge until the hand is far enough ahead, and then comes off.
 */
export function slideMagnets(
  pieces: readonly MagnetPiece[],
  motion: MagnetMotion,
  {
    fixed = [],
    held = [],
    halfWidth,
    permeability = 1,
  }: Readonly<{
    /** Ids that something else moves. */
    fixed?: readonly string[];
    /** Ids whose place now comes from the hand. */
    held?: readonly string[];
    halfWidth: number;
    /** Of the iron; 1 is wood. */
    permeability?: number;
  }>,
  seconds: number,
): readonly Hit[] {
  const { speeds, hands, pinned } = motion,
    known = new Set(hands.keys()),
    situation = () =>
      JSON.stringify([pieces, fixed, held, permeability, [...hands.values()].map(({ at }) => at)]);
  followHand(pieces, motion, held);
  if (motion.resting === situation()) {
    return [];
  }
  const hits: Hit[] = [];
  const steps = Math.min(50, Math.ceil(seconds / step)),
    dt = Math.min(0.1, seconds) / steps,
    magnets = pieces.filter(({ kind }) => kind === 'magnet'),
    irons = pieces.filter(({ kind }) => kind === 'bar' || kind === 'disc'),
    solid = [...irons, ...magnets],
    loose = solid.filter(({ id }) => !fixed.includes(id) && !held.includes(id)),
    inHand = solid.filter(({ id }) => held.includes(id));
  const near = (a: MagnetPiece, b: MagnetPiece) =>
      Math.hypot(a.x - b.x, a.y - b.y) <
      Math.hypot(a.halfX, a.halfY) + Math.hypot(b.halfX, b.halfY) + 2 * touch,
    touches = (a: MagnetPiece, b: MagnetPiece) =>
      near(a, b) && touching(outline(a, touch / 2), outline(b, touch / 2)).length > 0;
  if (!inHand.length) {
    pinned.clear();
  }
  // What a piece clings to when the hand takes it: magnets, also through iron in between.
  const reached = inHand.filter(({ id }) => !known.has(id));
  for (const piece of reached) {
    for (const other of loose) {
      if (!reached.includes(other) && !pinned.has(other.id) && touches(piece, other)) {
        if (other.kind === 'magnet') {
          pinned.add(other.id);
        } else {
          reached.push(other);
        }
      }
    }
  }
  const free = loose.filter(({ id }) => !pinned.has(id)),
    stuck = loose.filter(({ id }) => pinned.has(id));
  for (const id of speeds.keys()) {
    if (!free.some((piece) => piece.id === id)) {
      speeds.delete(id);
    }
  }
  const ways = inHand.map((piece) => {
    const { from, at, speed } = hands.get(piece.id)!;
    return { piece, from, to: at, speed };
  });
  const massOf = ({ kind, halfX, halfY }: MagnetPiece) =>
      kind === 'magnet' ? 1 : ironWeight * halfX * halfY * (kind === 'disc' ? Math.PI : 4),
    /** Per mass. */
    inertia = ({ kind, halfX, halfY }: MagnetPiece) =>
      kind === 'disc' ? (halfX * halfX) / 2 : (halfX * halfX + halfY * halfY) / 3;
  // Magnetising iron takes time: again only once something has moved, and for many pieces not every step.
  const rest = Math.ceil((steps * irons.length) / 12);
  const ironForces = (k: number) => {
    if (!irons.length || !magnets.length || permeability <= 1) {
      return undefined;
    }
    const { pulls } = motion;
    if (
      !pulls ||
      (k % rest === 0 &&
        solid.some(
          ({ x, y, rotation, halfX }, k) =>
            Math.hypot(x - pulls.at[k].x, y - pulls.at[k].y) +
              halfX * Math.abs(rotation - pulls.at[k].rotation) >
            0.002,
        ))
    ) {
      motion.pulls = { at: solid.map(poseOf), on: ironPulls(irons, magnets, permeability, motion.irons) };
    }
    return motion.pulls!.on;
  };
  const pullsNow = (k: number) => {
    const fromIron = ironForces(k),
      fromMagnets = magnetPulls(magnets);
    return (piece: MagnetPiece): Pull => {
      const a = fromIron?.[solid.indexOf(piece)],
        b = fromMagnets[magnets.indexOf(piece)],
        mass = massOf(piece),
        of = (axis: keyof Pull) => ((a?.[axis] ?? 0) + (b?.[axis] ?? 0)) / mass;
      return { x: of('x'), y: of('y'), turn: of('turn') };
    };
  };
  // Something other than the place may have changed since the last frame: the strength, the size, the material.
  motion.pulls = undefined;
  for (let k = 0; k < steps; k++) {
    const contacts = pieces.flatMap((a, i) =>
      pieces
        .slice(i + 1)
        .flatMap((b) =>
          (free.includes(a) ||
            free.includes(b) ||
            (inHand.includes(a) ? stuck.includes(b) : stuck.includes(a) && inHand.includes(b))) &&
          near(a, b)
            ? touching(outline(a), outline(b)).map((contact) => ({ a, b, ...contact }))
            : [],
        ),
    );
    motion.touched.forEach((apart, pair) => motion.touched.set(pair, apart + dt));
    const forceOn = pullsNow(k);
    for (const piece of free) {
      const force = forceOn(piece),
        speed = speeds.get(piece.id),
        arm = Math.sqrt(inertia(piece)),
        strength = Math.hypot(force.x, force.y, force.turn / arm);
      // Lying still, it needs a push to get going; touching a neighbour it already lies where it was pulled to.
      if (!speed && strength < stick) {
        continue;
      }
      const v = speed ?? { x: 0, y: 0, turn: 0 };
      v.x += dt * force.x;
      v.y += dt * force.y;
      v.turn += (dt * force.turn) / (arm * arm);
      speeds.set(piece.id, v);
    }
    for (const { piece, from, to, speed } of ways) {
      const part = (k + 1) / steps,
        ahead = {
          x: from.x + part * (to.x - from.x) - piece.x,
          y: from.y + part * (to.y - from.y) - piece.y,
          turn: from.rotation + part * (to.rotation - from.rotation) - piece.rotation,
        };
      const pulled = stuck.some((other) => touches(piece, other)),
        far = Math.hypot(ahead.x, ahead.y) + piece.halfX * Math.abs(ahead.turn);
      if (pulled ? far < tear : free.some((other) => touches(piece, other))) {
        const force = forceOn(piece),
          // The hand's pull decides when a piece comes off, however light it is.
          stiff = pulled ? tug / Math.sqrt(massOf(piece)) : hold;
        speed.x += dt * (stiff * stiff * ahead.x + force.x - 2 * stiff * speed.x);
        speed.y += dt * (stiff * stiff * ahead.y + force.y - 2 * stiff * speed.y);
        speed.turn +=
          dt * (stiff * stiff * ahead.turn + force.turn / inertia(piece) - 2 * stiff * speed.turn);
      } else {
        const moved =
            (Math.hypot(to.x - from.x, to.y - from.y) + piece.halfX * Math.abs(to.rotation - from.rotation)) /
            steps,
          share = Math.min(1, (moved + snap * dt) / (far || 1));
        Object.assign(speed, {
          x: (share * ahead.x) / dt,
          y: (share * ahead.y) / dt,
          turn: (share * ahead.turn) / dt,
        });
      }
    }
    // Contacts stop what moves together, sharing the push between both; a few rounds settle a row of magnets.
    const parts = (piece: MagnetPiece) => {
      const v = speeds.get(piece.id) ?? hands.get(piece.id)?.speed;
      return free.includes(piece) || inHand.includes(piece)
        ? {
            v: v ?? { x: 0, y: 0, turn: 0 },
            mass: 1 / massOf(piece),
            turn: 1 / (massOf(piece) * inertia(piece)),
          }
        : { v: { x: 0, y: 0, turn: 0 }, mass: 0, turn: 0 };
    };
    const pushes = contacts.map((contact) => ({ ...contact, sum: 0, side: 0 }));
    for (let round = 0; round < 16; round++) {
      for (const contact of pushes) {
        const { a, b, x, y, nx, ny, depth } = contact,
          one = parts(a),
          two = parts(b),
          [ax, ay, bx, by] = [x - a.x, y - a.y, x - b.x, y - b.y];
        const along = (dx: number, dy: number) =>
          (two.v.x - two.v.turn * by - one.v.x + one.v.turn * ay) * dx +
          (two.v.y + two.v.turn * bx - one.v.y - one.v.turn * ax) * dy;
        const share = (dx: number, dy: number) =>
          one.mass + two.mass + one.turn * (ax * dy - ay * dx) ** 2 + two.turn * (bx * dy - by * dx) ** 2;
        const give = (dx: number, dy: number, amount: number) => {
          one.v.x -= amount * one.mass * dx;
          one.v.y -= amount * one.mass * dy;
          one.v.turn -= amount * one.turn * (ax * dy - ay * dx);
          two.v.x += amount * two.mass * dx;
          two.v.y += amount * two.mass * dy;
          two.v.turn += amount * two.turn * (bx * dy - by * dx);
        };
        if (round === 0) {
          const closing = -along(nx, ny),
            pair = `${a.id} ${b.id}`,
            apart = motion.touched.get(pair) ?? Infinity,
            energy = (0.5 * closing ** 2) / share(nx, ny);
          if (closing > knocks.speed && apart > knocks.apart) {
            const iron = a.kind === 'bar' || a.kind === 'disc' || b.kind === 'bar' || b.kind === 'disc';
            hits.push({
              after: (k + 1) * dt,
              x,
              energy,
              on: !iron ? 'magnet' : permeability > 1 ? 'iron' : 'wood',
            });
          }
          motion.touched.set(pair, 0);
        }
        const before = contact.sum;
        contact.sum = Math.max(0, before - along(nx, ny) / share(nx, ny));
        give(nx, ny, contact.sum - before);
        const was = contact.side,
          most = grip * contact.sum;
        contact.side = Math.max(-most, Math.min(most, was - along(-ny, nx) / share(-ny, nx)));
        give(-ny, nx, contact.side - was);
        // Out of each other, without gaining speed.
        if (round === 0 && depth > slack) {
          const out = (0.3 * (depth - slack)) / (one.mass + two.mass);
          a.x -= out * one.mass * nx;
          a.y -= out * one.mass * ny;
          b.x += out * two.mass * nx;
          b.y += out * two.mass * ny;
        }
        for (const [piece, part] of [
          [a, one],
          [b, two],
        ] as const) {
          if (free.includes(piece) && (part.v.x || part.v.y || part.v.turn)) {
            speeds.set(piece.id, part.v);
          }
        }
      }
    }
    for (const piece of free) {
      const v = speeds.get(piece.id);
      if (!v) {
        continue;
      }
      const arm = Math.sqrt(inertia(piece)),
        pace = Math.hypot(v.x, v.y, v.turn * arm),
        kept = Math.max(0, Math.min(fastest, pace * (1 - drag * dt)) - slide * dt);
      // Slower than one step of friction: it lies still.
      if (pace <= 2 * slide * dt) {
        speeds.delete(piece.id);
        continue;
      }
      v.x *= kept / pace;
      v.y *= kept / pace;
      v.turn *= kept / pace;
      piece.x += dt * v.x;
      piece.y += dt * v.y;
      piece.rotation += dt * v.turn;
      keepOnSheet(piece, halfWidth, v);
    }
    for (const { piece, speed } of ways) {
      piece.x += dt * speed.x;
      piece.y += dt * speed.y;
      piece.rotation += dt * speed.turn;
      keepOnSheet(piece, halfWidth, speed);
    }
  }
  pieces.forEach((piece) => motion.left.set(piece.id, poseOf(piece)));
  let behind = false;
  for (const { piece, to, speed } of ways) {
    hands.set(piece.id, { from: to, at: to, left: poseOf(piece), speed });
    behind ||= Math.hypot(speed.x, speed.y, piece.halfX * speed.turn) > 0.01;
    // Pushed at instead of pulled off, a magnet gives way.
    for (const other of stuck) {
      const [contact] = touching(outline(piece, touch / 2), outline(other, touch / 2));
      if (contact && (to.x - piece.x) * contact.nx + (to.y - piece.y) * contact.ny > touch) {
        pinned.delete(other.id);
      }
    }
  }
  // Out of reach, it is loose again.
  const forceOn = stuck.length ? pullsNow(steps) : undefined;
  for (const other of stuck) {
    const force = forceOn!(other);
    if (
      Math.hypot(force.x, force.y, force.turn / Math.sqrt(inertia(other))) < stick &&
      !inHand.some((piece) => touches(piece, other))
    ) {
      pinned.delete(other.id);
    }
  }
  // Magnets jammed together press on each other without getting anywhere: that is rest too.
  const strayed = pieces.some(({ x, y, rotation, halfX }, k) => {
    const from = motion.from[k];
    return !from || Math.hypot(x - from.x, y - from.y, halfX * (rotation - from.rotation)) > still.distance;
  });
  if (strayed || motion.from.length !== pieces.length) {
    motion.from = pieces.map(poseOf);
    motion.since = 0;
  }
  motion.since += seconds;
  if (!behind && (!speeds.size || motion.since > still.seconds)) {
    speeds.clear();
    motion.resting = situation();
  }
  return hits;
}

/** A magnet falling down its lane, kept from frame to frame. */
export type MagnetFall = {
  /** Where its lane is; undefined for a magnet more than there are lanes. */
  readonly lane: number | undefined;
  /** Where it was left. */
  y: number;
  speed: number;
  /** Since the hand let go, until it first touched the floor. */
  seconds: number;
  landed: boolean;
};
/**
 * What it takes to hold a magnet of Strength 1 up, in the unit its field gives: beside copper of the opening's
 * conductivity a magnet then falls at 0.27 table units a second.
 */
const weight = 3.18e-3,
  /** Table units a second squared: a magnet beside plastic is down in under a second. */
  gravity = 4,
  bounce = 0.25;

/**
 * What part of its weight the currents that a falling magnet drives in the strips beside it carry, per table unit a
 * second. At these speeds the currents follow the magnet at once: kappa v B across the motion in every spot of the metal,
 * and the magnet's field pulls on each. Where metal is thick, good and passed quickly their own field holds them up: the
 * last factor is a fit to the exact answer for endless plates, good to 1% up to conductivity x speed 27.
 */
function currentDrag(magnet: MagnetPiece, strips: readonly MagnetPiece[], speed: number): number {
  const across = 3,
    along = 32,
    reach = 0.5;
  let drag = 0;
  for (const { x, y, rotation, halfX, halfY, strength } of strips) {
    // Sampled along and across the strip, which may be turned, where it is near the magnet.
    const c = Math.cos(rotation),
      s = Math.sin(rotation),
      middle = (magnet.x - x) * c + (magnet.y - y) * s,
      from = Math.max(-halfX, middle - reach),
      cell = (Math.min(halfX, middle + reach) - from) / along,
      wide = (2 * halfY) / across;
    if (!strength || cell <= 0 || Math.abs((magnet.y - y) * c - (magnet.x - x) * s) > reach + halfY) {
      continue;
    }
    let square = 0;
    for (let i = 0; i < across; i++) {
      for (let k = 0; k < along; k++) {
        const u = from + (k + 0.5) * cell,
          v = (i + 0.5) * wide - halfY,
          [b] = barMagnetField(magnet, x + u * c - v * s, y + u * s + v * c);
        square += b * b * wide * cell;
      }
    }
    drag += (strength * square) / (1 + ((strength * speed * 2 * halfY) / 2.5) ** 2);
  }
  return drag / weight;
}

/**
 * Magnets fall upright, each in its lane, to the floor, in steps of at most 1/120 s, so that how long frames take makes
 * no difference to the race.
 */
export function dropMagnets(
  pieces: readonly MagnetPiece[],
  falls: Map<string, MagnetFall>,
  held: readonly string[],
  seconds: number,
): readonly Hit[] {
  const hits: Hit[] = [];
  const magnets = pieces.filter(({ kind }) => kind === 'magnet'),
    strips = pieces.filter(({ kind }) => kind in conducts);
  magnets.forEach((piece) => {
    piece.rotation = ((Math.sin(piece.rotation) > 0 ? 1 : -1) * Math.PI) / 2;
    const fall = falls.get(piece.id);
    if (!fall) {
      piece.y = brakeTrack.start;
    }
    const [lane] = fall
      ? [fall.lane]
      : brakeTrack.lanes
          .filter((x) => !magnets.some(({ id }) => falls.get(id)?.lane === x))
          .toSorted((a, b) => Math.abs(a - piece.x) - Math.abs(b - piece.x));
    piece.x = lane ?? piece.x;
    // Found elsewhere, something moved it while the scene stood still (a drag, an Undo): it falls anew from there.
    if (!fall || held.includes(piece.id) || Math.abs(piece.y - fall.y) > 1e-4) {
      falls.set(piece.id, { lane, y: piece.y, speed: 0, seconds: 0, landed: false });
    }
    piece.y = Math.max(piece.halfX - 1, Math.min(brakeTrack.floor - piece.halfX, piece.y));
  });
  const steps = Math.ceil(seconds * 120),
    dt = seconds / steps;
  for (let k = 0; k < steps; k++) {
    const between = magnetPulls(magnets);
    magnets.forEach((piece, i) => {
      const fall = falls.get(piece.id)!,
        floor = brakeTrack.floor - piece.halfX;
      if (held.includes(piece.id) || (fall.landed && fall.speed === 0 && piece.y >= floor)) {
        return;
      }
      const pull = gravity * (1 + between[i].y / (push * weight)),
        slowed = Math.max(1e-3, gravity * currentDrag(piece, strips, fall.speed)),
        steady = pull / slowed,
        lost = -Math.expm1(-slowed * dt);
      piece.y += steady * dt + ((fall.speed - steady) * lost) / slowed;
      fall.speed += (steady - fall.speed) * lost;
      fall.seconds += fall.landed ? 0 : dt;
      const under = piece.y - floor;
      if (under >= 0) {
        piece.y = floor;
        if (!fall.landed) {
          fall.seconds -= under / Math.max(fall.speed, 1e-6);
          fall.landed = true;
        }
        if (fall.speed > knocks.speed) {
          hits.push({ after: (k + 1) * dt, x: piece.x, energy: 0.5 * fall.speed ** 2, on: 'floor' });
        }
        // Too slow to leave the floor for longer than a frame or two: it lies.
        fall.speed = fall.speed > 0.3 ? -bounce * fall.speed : 0;
      }
    });
  }
  magnets.forEach((piece) => (falls.get(piece.id)!.y = piece.y));
  return hits;
}

/** The stopwatch above each lane, which goes by the material its magnet falls along. */
function laneWatches(
  pieces: readonly MagnetPiece[],
  falls: ReadonlyMap<string, MagnetFall>,
  toWorld: (x: number, y: number) => Readonly<{ x: number; y: number }>,
): LaneWatch[] {
  const strips = pieces.flatMap(({ kind, x }) =>
    kind in conducts ? [{ x, material: kind as StripMaterial }] : [],
  );
  return pieces.flatMap(({ id, kind, x }) => {
    const fall = falls.get(id),
      beside = strips.toSorted((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    return kind === 'magnet' && beside
      ? [
          {
            id,
            ...toWorld(x, brakeTrack.watch),
            material: beside.material,
            seconds: fall?.seconds ?? 0,
            landed: fall?.landed ?? false,
          },
        ]
      : [];
  });
}

/** A lane's stopwatch: the place above it in the world, what its strips are made of, and how its magnet does. */
export type LaneWatch = Readonly<{
  id: string;
  x: number;
  y: number;
  material: StripMaterial;
  seconds: number;
  landed: boolean;
}>;

/** Moves the pieces of every magnet table and brake of a scene, after its other motion. */
export function createMagnetMotion() {
  let motions = new Map<string, MagnetMotion>(),
    falls = new Map<string, MagnetFall>(),
    clocks = new Map<string, { now: number; knocks: readonly KnockAt[] }>(),
    lanes = new Map<string, readonly LaneWatch[]>(),
    touched = false;
  return {
    /** The stopwatches of a brake. */
    watches: (grid: string) => lanes.get(grid),
    /** What knocked in the last second, and the seconds since the Restart that say when. */
    knocks: (grid: string) => clocks.get(grid),
    /** `held` are the objects in the hand; `placed` says that an edit moved something. */
    advance(
      document: FieldDocument,
      state: SpatialRuntimeState,
      frames: (state: SpatialRuntimeState) => ReadonlyMap<string, CompositionFrame>,
      secondsOf: (node: GridFieldObject) => number,
      held: ReadonlySet<string>,
      placed: boolean,
      restarted: boolean,
      playing: boolean,
    ): SpatialRuntimeState {
      const tables = sceneGrids(document).filter(({ node }) => onMagnets(node));
      lanes = new Map();
      if (!tables.length) {
        return state;
      }
      if (restarted) {
        motions = new Map();
        falls = new Map();
        clocks = new Map();
        touched = false;
      }
      const world = frames(state);
      const parents = new Map<string, string>();
      const visit = (node: FieldObjectDefinition): void => {
        if (node.kind === 'group') {
          node.children.forEach((child) => {
            parents.set(child.id, node.id);
            visit(child);
          });
        }
      };
      visit(document.root);
      const inHand = (id: string | undefined): boolean =>
        id !== undefined && (held.has(id) || inHand(parents.get(id)));
      const poses = { ...state.poses };
      let changed = false;
      for (const { node, running } of tables) {
        const seconds = secondsOf(node),
          // While one scene glides into this one its pieces are under way and the clock stands at 0.
          begun = state.time > 0 || seconds > 0;
        const { halfWidth, scale, turn, toWorld } = sheet(node, world.get(node.id)!),
          pieces = magnetPieces(document, node, world),
          before = pieces.map((piece) => ({ ...piece }));
        touched ||= (placed && begun) || pieces.some(({ id }) => inHand(id));
        const swinger =
          node.grid.params.opening === 1 && !touched && state.time < swing.seconds + 1
            ? pieces.find(({ kind }) => kind === 'magnet')
            : undefined;
        if (swinger && running) {
          swinger.rotation += swingAt(state.time) - swingAt(Math.max(0, state.time - seconds));
        }
        const falling = node.grid.solver === 'brake';
        let hits: readonly Hit[] = [];
        if (falling && running && begun) {
          hits = dropMagnets(
            pieces,
            falls,
            pieces.filter(({ id }) => inHand(id)).map(({ id }) => id),
            seconds,
          );
        } else if (!falling && begun) {
          const motion = motions.get(node.id) ?? magnetsAtRest(),
            held = pieces.filter(({ id }) => id !== swinger?.id && inHand(id)).map(({ id }) => id);
          motions.set(node.id, motion);
          if (running && seconds > 0) {
            hits = slideMagnets(
              pieces,
              motion,
              {
                fixed: swinger ? [swinger.id] : [],
                held,
                halfWidth,
                permeability: node.grid.params.permeability,
              },
              seconds,
            );
          } else if (running && playing) {
            followHand(pieces, motion, held);
          } else {
            // Paused, a piece goes straight to the hand.
            motion.hands.clear();
            motion.left.clear();
          }
        }
        const { now, knocks: earlier } = clocks.get(node.id) ?? { now: 0, knocks: [] };
        clocks.set(node.id, {
          now: now + seconds,
          knocks: [
            ...earlier.filter(({ at }) => at > now - 1),
            ...hits.map(({ after, x, energy, on }) => ({ at: now + after, side: x / halfWidth, energy, on })),
          ],
        });
        pieces.forEach((piece, k) => {
          if (!falling && begun) {
            keepOnSheet(piece, halfWidth);
          }
          const was = before[k],
            [dx, dy, dr] = [piece.x - was.x, piece.y - was.y, piece.rotation - was.rotation];
          if (!dx && !dy && !dr) {
            return;
          }
          const at = world.get(piece.id)!,
            cos = Math.cos(turn) / scale,
            sin = Math.sin(turn) / scale,
            parent = world.get(parents.get(piece.id)!) ?? identityCompositionFrame;
          const moved = composeCompositionFrames(inverseCompositionFrame(parent), {
            ...at,
            x: at.x + dx * cos + dy * sin,
            y: at.y + dy * cos - dx * sin,
          });
          const pose = poses[piece.id];
          poses[piece.id] = {
            ...pose,
            frame: { ...pose.frame, x: moved.x, y: moved.y, rotation: pose.frame.rotation + dr },
          };
          changed = true;
        });
        if (falling) {
          lanes.set(node.id, laneWatches(pieces, falls, toWorld));
        }
      }
      return changed ? { ...state, poses } : state;
    },
  };
}
