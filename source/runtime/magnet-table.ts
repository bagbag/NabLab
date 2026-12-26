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
import type { SpatialRuntimeState } from './spatial-state';

/** Something on a magnet table, in table units: the sheet is 2 high with its middle at 0, y down as the grid lies. */
export type MagnetPiece = {
  readonly id: string;
  readonly kind: 'magnet' | 'disc' | 'bar' | 'compass';
  x: number;
  y: number;
  /** A magnet's north end lies along local +x. */
  rotation: number;
  readonly halfX: number;
  readonly halfY: number;
  /** The field a magnet would have if it were endlessly long. */
  readonly strength: number;
};

/** What fields/magnet-table.wgsl holds. */
export const magnetPieceLimit = 32;
const headerWords = 4,
  pieceWords = 8;
export const magnetTableBytes = 4 * (headerWords + pieceWords * magnetPieceLimit);
const kinds = ['magnet', 'disc', 'bar', 'compass'] as const;

/** World to table units and back, as the linear part's scale and turn and the sheet's middle. */
function sheet(node: GridFieldObject, world: CompositionFrame) {
  const [a, b, c, d, e, f] = gridCellTransform(node, world),
    { nx, ny } = gridLattice(node.grid, node.frame),
    unit = 2 / ny;
  return {
    halfWidth: nx / ny,
    scale: unit * Math.hypot(a, d),
    turn: Math.atan2(d, a),
    toTable: (x: number, y: number) => ({
      x: unit * (a * x + b * y + c - (nx - 1) / 2),
      y: unit * (d * x + e * y + f - (ny - 1) / 2),
    }),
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
        half = size * scale;
      pieces.push({
        id: object.id,
        kind:
          object.appearance === 'bar-magnet'
            ? 'magnet'
            : object.appearance === 'compass'
              ? 'compass'
              : object.producer.shape === 'circle'
                ? 'disc'
                : 'bar',
        ...toTable(x, y),
        rotation: rotation + turn,
        halfX: object.producer.shape === 'circle' ? half : half * object.producer.aspect,
        halfY: half,
        strength: gain * object.gain,
      });
    }
  };
  visit(document.root, false, 1);
  return pieces.slice(0, magnetPieceLimit);
}

export function packMagnetTable(
  pieces: readonly MagnetPiece[],
  permeability: number,
): Float32Array<ArrayBuffer> {
  const words = new Float32Array(magnetTableBytes / 4);
  new Uint32Array(words.buffer, 0, 1)[0] = pieces.length;
  words[1] = permeability;
  pieces.forEach(({ x, y, rotation, halfX, halfY, strength, kind }, k) =>
    words.set(
      [x, y, Math.cos(rotation), Math.sin(rotation), halfX, halfY, strength, kinds.indexOf(kind)],
      headerWords + pieceWords * k,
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

/** Moves the pieces of every magnet table of a scene, after its other motion. */
export function createMagnetMotion() {
  let motions = new Map<string, MagnetMotion>(),
    touched = false;
  return {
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
      const tables = sceneGrids(document).filter(({ node }) => node.grid.solver === 'magnets');
      if (!tables.length) {
        return state;
      }
      if (restarted) {
        motions = new Map();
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
        const { halfWidth, scale, turn } = sheet(node, world.get(node.id)!),
          pieces = magnetPieces(document, node, world),
          before = pieces.map((piece) => ({ ...piece }));
        touched ||= (placed && !restarted) || pieces.some(({ id }) => inHand(id));
        const swinger =
          node.grid.params.opening === 1 && !touched && state.time < swing.seconds + 1
            ? pieces.find(({ kind }) => kind === 'magnet')
            : undefined;
        if (swinger && running) {
          swinger.rotation += swingAt(state.time) - swingAt(Math.max(0, state.time - seconds));
        }
        if (running && seconds > 0) {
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
          keepOnSheet(piece, halfWidth);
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
      }
      return changed ? { ...state, poses } : state;
    },
  };
}
