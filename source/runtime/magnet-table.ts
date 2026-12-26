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
import { brakeTrack } from '../model/magnet-scenes';
import type { ObjectAppearance } from '../model/scene-presentation';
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

/** The field of a bar magnet at a table point: `magnet_bar_field` in fields/magnet-table.wgsl. */
export function barMagnetField(piece: MagnetPiece, x: number, y: number): readonly [number, number] {
  const cos = Math.cos(piece.rotation),
    sin = Math.sin(piece.rotation),
    dx = x - piece.x,
    dy = y - piece.y,
    u = dx * cos + dy * sin,
    v = dy * cos - dx * sin,
    [l, r, above, below] = [u + piece.halfX, u - piece.halfX, v - piece.halfY, v + piece.halfY],
    k = -piece.strength / (4 * Math.PI),
    angle = (a: number, b: number) => (b >= 0 ? 1 : -1) * Math.atan2(a, Math.abs(b)),
    along = 2 * k * (angle(l, above) - angle(r, above) - angle(l, below) + angle(r, below)),
    square = (a: number, b: number) => a * a + b * b + 1e-10,
    across = -k * Math.log((square(l, above) * square(r, below)) / (square(r, above) * square(l, below)));
  return [along * cos - across * sin, along * sin + across * cos];
}

// How the pieces move, in table units and scene seconds; a magnet's mass is 1. Chosen so that two magnets at Strength 1
// find each other from about half a magnet's length and meet within a third of a second.
const push = 900,
  /** What it takes to start a magnet sliding or turning, and what slows it once it moves. */
  stick = 4,
  slide = 2.5,
  drag = 2.5,
  grip = 0.35,
  fastest = 5,
  step = 1 / 500,
  /** Poles closer than this pull no harder. */
  blunt = 0.02,
  /** Overlap that is left alone, so that touching pieces lie still. */
  slack = 0.002;
/** The first magnet's own slow swing after a Restart: its seconds and how far it turns. */
const swing = { seconds: 11, angle: -1.9 } as const;
const swingAt = (time: number) =>
  time < swing.seconds ? swing.angle * Math.sin((Math.PI * time) / swing.seconds) ** 2 : 0;

type Speed = { x: number; y: number; turn: number };
/** How the magnets of one table move, kept from frame to frame. */
export type MagnetMotion = {
  readonly speeds: Map<string, Speed>;
  /** The pieces and hands with which nothing moved; until they change, nothing will. */
  resting: string;
  /** Where the pieces were `since` seconds ago; none has gone further than `still.distance` from there. */
  from: readonly Readonly<{ x: number; y: number; rotation: number }>[];
  since: number;
};
export const magnetsAtRest = (): MagnetMotion => ({ speeds: new Map(), resting: '', from: [], since: 0 });
const still = { distance: 0.004, seconds: 0.35 } as const;
type Contact = { x: number; y: number; nx: number; ny: number; depth: number };
type Outline = Readonly<{ x: number; y: number; halfX: number; halfY: number; cos: number; sin: number }>;

const outline = ({ x, y, rotation, halfX, halfY }: MagnetPiece): Outline => ({
  x,
  y,
  halfX,
  halfY,
  cos: Math.cos(rotation),
  sin: Math.sin(rotation),
});
const corners = ({ x, y, halfX, halfY, cos, sin }: Outline) =>
  [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ].map(([i, j]) => [x + i * halfX * cos - j * halfY * sin, y + i * halfX * sin + j * halfY * cos]);

/** Where two boxes overlap: up to two points, with the normal from `a` to `b` (separating axes, then clipping). */
function touching(a: Outline, b: Outline): Contact[] {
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

/**
 * What magnets do to each other, as the force and turning force on each: the poles on their end faces pull and push in
 * pairs. Outside a magnet its poles make the same field as `barMagnetField`; in pairs, what one gets the other gives, so
 * touching magnets cannot push themselves along.
 */
function pulls(magnets: readonly MagnetPiece[]): Speed[] {
  const points = 6,
    poles = magnets.map((piece) => {
      const cos = Math.cos(piece.rotation),
        sin = Math.sin(piece.rotation);
      return [1, -1].flatMap((end) =>
        Array.from({ length: points }, (_, k) => {
          const across = ((2 * k + 1) / points - 1) * piece.halfY;
          return {
            x: end * piece.halfX * cos - across * sin,
            y: end * piece.halfX * sin + across * cos,
            pole: (end * piece.strength * 2 * piece.halfY) / points,
          };
        }),
      );
    }),
    total = magnets.map(() => ({ x: 0, y: 0, turn: 0 }));
  for (let i = 0; i < magnets.length; i++) {
    for (let j = i + 1; j < magnets.length; j++) {
      const apartX = magnets[j].x - magnets[i].x,
        apartY = magnets[j].y - magnets[i].y;
      for (const a of poles[i]) {
        for (const b of poles[j]) {
          const x = apartX + b.x - a.x,
            y = apartY + b.y - a.y,
            force = (push * a.pole * b.pole) / (2 * Math.PI * (x * x + y * y + blunt * blunt));
          total[i].x -= force * x;
          total[i].y -= force * y;
          total[i].turn -= force * (a.x * y - a.y * x);
          total[j].x += force * x;
          total[j].y += force * y;
          total[j].turn += force * (b.x * y - b.y * x);
        }
      }
    }
  }
  return total;
}

/** Moves a piece that has left the sheet back onto it, and stops it there. */
function keepOnSheet(piece: MagnetPiece, halfWidth: number, speed?: Speed): void {
  const reach = corners(outline(piece)).reduce(
    (most, [x, y]) => [Math.max(most[0], Math.abs(x - piece.x)), Math.max(most[1], Math.abs(y - piece.y))],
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
 * Magnets let go near each other turn, jump together and lie still; like poles push off. Table friction holds everything
 * else where it is. Iron, compasses and what the hand holds stand still, and no magnet passes through them.
 */
export function slideMagnets(
  pieces: readonly MagnetPiece[],
  motion: MagnetMotion,
  /** Ids that something else moves, or the hand holds. */
  fixed: readonly string[],
  halfWidth: number,
  seconds: number,
): void {
  const situation = () => JSON.stringify([pieces, fixed]),
    { speeds } = motion;
  if (motion.resting === situation()) {
    return;
  }
  const magnets = pieces.filter(({ kind }) => kind === 'magnet'),
    free = magnets.filter(({ id }) => !fixed.includes(id)),
    steps = Math.min(50, Math.ceil(seconds / step)),
    dt = Math.min(0.1, seconds) / steps;
  for (const { id } of pieces) {
    if (!free.some((piece) => piece.id === id)) {
      speeds.delete(id);
    }
  }
  const inertia = ({ halfX, halfY }: MagnetPiece) => (halfX * halfX + halfY * halfY) / 3;
  for (let k = 0; k < steps; k++) {
    const contacts = pieces.flatMap((a, i) =>
      pieces
        .slice(i + 1)
        .flatMap((b) =>
          (free.includes(a) || free.includes(b)) &&
          Math.hypot(a.x - b.x, a.y - b.y) < Math.hypot(a.halfX, a.halfY) + Math.hypot(b.halfX, b.halfY)
            ? touching(outline(a), outline(b)).map((contact) => ({ a, b, ...contact }))
            : [],
        ),
    );
    const forces = pulls(magnets);
    for (const piece of free) {
      const force = forces[magnets.indexOf(piece)],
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
    // Contacts stop what moves together, sharing the push between both; a few rounds settle a row of magnets.
    const parts = (piece: MagnetPiece) => {
      const v = speeds.get(piece.id);
      return free.includes(piece)
        ? { v: v ?? { x: 0, y: 0, turn: 0 }, mass: 1, turn: 1 / inertia(piece) }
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
          if (part.mass && (part.v.x || part.v.y || part.v.turn)) {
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
  }
  // Magnets jammed together press on each other without getting anywhere: that is rest too.
  const strayed = pieces.some(({ x, y, rotation, halfX }, k) => {
    const from = motion.from[k];
    return !from || Math.hypot(x - from.x, y - from.y, halfX * (rotation - from.rotation)) > still.distance;
  });
  if (strayed || motion.from.length !== pieces.length) {
    motion.from = pieces.map(({ x, y, rotation }) => ({ x, y, rotation }));
    motion.since = 0;
  }
  motion.since += seconds;
  if (!speeds.size || motion.since > still.seconds) {
    speeds.clear();
    motion.resting = situation();
  }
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
): void {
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
    const between = pulls(magnets);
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
        // Too slow to leave the floor for longer than a frame or two: it lies.
        fall.speed = fall.speed > 0.3 ? -bounce * fall.speed : 0;
      }
    });
  }
  magnets.forEach((piece) => (falls.get(piece.id)!.y = piece.y));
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
    lanes = new Map<string, readonly LaneWatch[]>(),
    touched = false;
  return {
    /** The stopwatches of a brake. */
    watches: (grid: string) => lanes.get(grid),
    /** `held` are the objects in the hand; `placed` says that an edit moved something. */
    advance(
      document: FieldDocument,
      state: SpatialRuntimeState,
      frames: (state: SpatialRuntimeState) => ReadonlyMap<string, CompositionFrame>,
      seconds: number,
      held: ReadonlySet<string>,
      placed: boolean,
      restarted: boolean,
    ): SpatialRuntimeState {
      const tables = sceneGrids(document).filter(({ node }) => onMagnets(node));
      lanes = new Map();
      if (!tables.length) {
        return state;
      }
      if (restarted) {
        motions = new Map();
        falls = new Map();
        touched = false;
      }
      // While one scene glides into this one its pieces are under way and the clock stands at 0.
      const begun = state.time > 0 || seconds > 0;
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
        if (falling && running && begun) {
          dropMagnets(
            pieces,
            falls,
            pieces.filter(({ id }) => inHand(id)).map(({ id }) => id),
            seconds,
          );
        } else if (running && seconds > 0) {
          const motion = motions.get(node.id) ?? magnetsAtRest();
          motions.set(node.id, motion);
          slideMagnets(
            pieces,
            motion,
            pieces.filter(({ id }) => id === swinger?.id || inHand(id)).map(({ id }) => id),
            halfWidth,
            seconds,
          );
        }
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
