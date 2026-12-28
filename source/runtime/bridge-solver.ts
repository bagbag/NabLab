import {
  beamKinds,
  beamLength,
  bridgeGravity,
  bridgeSite,
  bridgeSteel,
  carriesRoad,
  groundAt,
  truckLoads,
  type BridgeBeam,
} from '../model/bridge';
import type { BridgeKnock } from '../model/bridge-sound';

/** Seconds a step. Four bridges tried end the same down to 2600 steps a second; at 2200 they fly apart. */
export const bridgeStep = 1 / 4000;

/**
 * Beams as strings of pieces about a metre long that stretch, with a spring against bending where two of one beam meet.
 * Beams are bolted together at their ends and turn freely there. Steel gives at its strength and tears after that.
 */
export type BridgeFrame = {
  nodes: number;
  /** Per node; there is room for one more at every end of a piece, as a break doubles its node. */
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly fx: Float64Array;
  readonly fy: Float64Array;
  readonly mass: Float64Array;
  /** 0 moves, 1 is bolted to the rock, 2 lies on a bearing it can slide along and slip off. */
  readonly fixed: Uint8Array;
  /** How many pieces end there. */
  readonly ends: Uint8Array;
  readonly pieces: number;
  /** Per piece: its two nodes, its beam, its length unloaded, its stiffness, and the force at which it gives. */
  readonly from: Int32Array;
  readonly to: Int32Array;
  readonly beam: Int32Array;
  readonly rest: Float64Array;
  readonly stiff: Float64Array;
  readonly limit: Float64Array;
  readonly damp: Float64Array;
  /** Force along it, above 0 where it is pulled. */
  readonly force: Float64Array;
  /** Plastic strain so far. */
  readonly worn: Float64Array;
  /** Per piece, the bend between it and the next piece of its beam: 0 stiffness where there is none. */
  readonly bendStiff: Float64Array;
  readonly bendRest: Float64Array;
  readonly bendLimit: Float64Array;
  readonly bendDamp: Float64Array;
  /** Moment, above 0 where the beam turns left. */
  readonly moment: Float64Array;
  readonly bent: Float64Array;
  /** Per beam: its first piece, and the push at which it buckles as a whole. */
  readonly first: Int32Array;
  readonly buckles: Float64Array;
  readonly road: Uint8Array;
  /** Beams in the order they broke, and what ended the first. */
  readonly broken: number[];
  /** What could be heard, by step, and what each beam has swallowed in bending for good, in joules, since `hearBridge`. */
  readonly heard: (BridgeKnock & Readonly<{ step: number }>)[];
  readonly swallowed: Float64Array;
  cause: 'bent' | 'crushed' | 'pulled' | undefined;
  steps: number;
};

/** Strain, and turn in radians, that steel bears past its strength before it tears. */
const tears = { strain: 0.05, turn: 0.4 } as const;
/** Pieces at a joint have bolt holes: a pulled beam tears there. */
const holes = 0.96;

export function buildFrame(beams: readonly BridgeBeam[], heldAt = onRock): BridgeFrame {
  const { cell } = bridgeSite,
    counts = beams.map(([x1, y1, x2, y2]) => Math.max(2, Math.round(cell * Math.hypot(x2 - x1, y2 - y1)))),
    pieces = counts.reduce((sum, count) => sum + count, 0),
    room = 4 * pieces + 2 * beams.length;
  const nodeList = () => new Float64Array(room),
    pieceList = () => new Float64Array(pieces);
  const frame: BridgeFrame = {
    nodes: 0,
    x: nodeList(),
    y: nodeList(),
    vx: nodeList(),
    vy: nodeList(),
    fx: nodeList(),
    fy: nodeList(),
    mass: nodeList(),
    fixed: new Uint8Array(room),
    ends: new Uint8Array(room),
    pieces,
    from: new Int32Array(pieces),
    to: new Int32Array(pieces),
    beam: new Int32Array(pieces),
    rest: pieceList(),
    stiff: pieceList(),
    limit: pieceList(),
    damp: pieceList(),
    force: pieceList(),
    worn: pieceList(),
    bendStiff: pieceList(),
    bendRest: pieceList(),
    bendLimit: pieceList(),
    bendDamp: pieceList(),
    moment: pieceList(),
    bent: pieceList(),
    first: new Int32Array(beams.length + 1),
    buckles: new Float64Array(beams.length),
    road: Uint8Array.from(beams, (beam) => Number(carriesRoad(beam))),
    broken: [],
    heard: [],
    swallowed: new Float64Array(beams.length),
    cause: undefined,
    steps: 0,
  };
  const joints = new Map<string, number>();
  const node = (x: number, y: number, held = 0) => {
    frame.x[frame.nodes] = x;
    frame.y[frame.nodes] = y;
    frame.fixed[frame.nodes] = held;
    return frame.nodes++;
  };
  const joint = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (!joints.has(key)) {
      joints.set(key, node(cell * x, cell * y, heldAt(x, y)));
    }
    return joints.get(key)!;
  };
  let s = 0;
  beams.forEach((beam, b) => {
    const [x1, y1, x2, y2] = beam,
      count = counts[b],
      kind = beamKinds[carriesRoad(beam) ? 'road' : 'steel'],
      dx = cell * (x2 - x1),
      dy = cell * (y2 - y1),
      length = Math.hypot(dx, dy),
      part = length / count,
      // As many pieces buckle, and sag under their own weight, at the load of the whole beam.
      share = (Math.PI / (2 * count) / Math.sin(Math.PI / (2 * count))) ** 2,
      flexible = bridgeSteel.stiffness * kind.area * kind.spread ** 2,
      // No beam is quite straight: a hair of a bend decides which way it buckles.
      bow = length / 500,
      start = joint(x1, y1),
      end = joint(x2, y2);
    frame.first[b] = s;
    frame.buckles[b] = (Math.PI ** 2 * flexible) / length ** 2;
    let before = start;
    for (let k = 1; k <= count; k++, s++) {
      const t = k / count,
        out = bow * Math.sin(Math.PI * t),
        next =
          k === count
            ? end
            : node(cell * x1 + t * dx - (out * dy) / length, cell * y1 + t * dy + (out * dx) / length);
      const stiff = (bridgeSteel.stiffness * kind.area) / part,
        half = (kind.mass * part) / 2;
      frame.from[s] = before;
      frame.to[s] = next;
      frame.beam[s] = b;
      frame.rest[s] = Math.hypot(frame.x[next] - frame.x[before], frame.y[next] - frame.y[before]);
      frame.stiff[s] = stiff;
      frame.limit[s] = bridgeSteel.strength * kind.area * (k === 1 || k === count ? holes : 1);
      frame.damp[s] = 0.06 * Math.sqrt(stiff * half);
      for (const at of [before, next]) {
        frame.mass[at] += half;
        frame.ends[at]++;
      }
      if (k < count) {
        frame.bendStiff[s] = (flexible * share) / part;
        frame.bendLimit[s] = bridgeSteel.strength * kind.area * kind.spread;
        frame.bendDamp[s] = 0.06 * part * Math.sqrt(frame.bendStiff[s] * half);
      }
      before = next;
    }
  });
  frame.first[beams.length] = s;
  for (let i = 0; i < pieces; i++) {
    if (frame.bendStiff[i]) {
      frame.bendRest[i] = turnAfter(frame, i);
    }
  }
  return frame;
}

/** The road's right end only lies there, as on a real bridge: held at both ends, a bare road would carry trucks like a rope. */
const onRock = (x: number, y: number) => {
  const { cell, span, anchors } = bridgeSite,
    right = x * cell === span;
  return (x === 0 || right) && (anchors as readonly number[]).includes(y * cell)
    ? right && y === 0
      ? 2
      : 1
    : 0;
};
/** Slid this far into the valley, the road's end falls off its bearing. */
const ledge = 0.6;

/** The angle from piece `s` to the next. */
function turnAfter({ x, y, from, to }: BridgeFrame, s: number) {
  const p = from[s],
    q = to[s],
    r = to[s + 1],
    ax = x[q] - x[p],
    ay = y[q] - y[p],
    bx = x[r] - x[q],
    by = y[r] - y[q];
  return Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
}

const lengthOf = ({ rest, first }: BridgeFrame, b: number) =>
  rest.subarray(first[b], first[b + 1]).reduce((sum, part) => sum + part, 0);

/** Takes what could be heard since it was last asked, each with the seconds since. */
export function hearBridge(frame: BridgeFrame): readonly (BridgeKnock & Readonly<{ ago: number }>)[] {
  const { heard, swallowed, steps, first, from, x } = frame,
    knocks: (BridgeKnock & Readonly<{ ago: number }>)[] = heard
      .splice(0)
      .map(({ step, ...knock }) => ({ ...knock, ago: (steps - step) * bridgeStep }));
  swallowed.forEach((energy, b) => {
    if (energy > 0) {
      knocks.push({ kind: 'bend', x: x[from[first[b]]], energy, length: lengthOf(frame, b), ago: 0 });
    }
  });
  swallowed.fill(0);
  return knocks;
}

/** Lets go of one end of a piece, which takes its share of the node's mass along. */
function tear(frame: BridgeFrame, s: number, end: 'from' | 'to') {
  const at = frame[end][s];
  const inner = end === 'to' ? s : s - 1;
  if (inner >= 0 && frame.to[inner] === at && frame.from[inner + 1] === at) {
    frame.bendStiff[inner] = 0;
    frame.moment[inner] = 0;
  }
  if (frame.ends[at] < 2) {
    return;
  }
  const i = frame.nodes++,
    half = (beamKinds[frame.road[frame.beam[s]] ? 'road' : 'steel'].mass * frame.rest[s]) / 2;
  frame.x[i] = frame.x[at];
  frame.y[i] = frame.y[at];
  frame.vx[i] = frame.vx[at];
  frame.vy[i] = frame.vy[at];
  frame.mass[i] = half;
  frame.mass[at] = Math.max(half / 2, frame.mass[at] - half);
  frame.ends[i] = 1;
  frame.ends[at]--;
  frame[end][s] = i;
  const b = frame.beam[s];
  if (!frame.broken.includes(b)) {
    frame.broken.push(b);
  }
  // What springs back is the stretch of the whole beam at its strength.
  const length = lengthOf(frame, b);
  frame.heard.push({
    kind: 'tear',
    step: frame.steps,
    x: frame.x[at],
    energy: (frame.limit[s] ** 2 * length) / (2 * frame.stiff[s] * frame.rest[s]),
    length,
  });
}
/** Metres a second below which nothing that strikes the ground is heard. */
const softly = 1.5;

/** What the steel does: sets the forces on all nodes from weight, stretch and bend, and tears what has had enough. */
function loadFrame(frame: BridgeFrame, gravity: number) {
  const { x, y, vx, vy, fx, fy, mass, from, to, rest, stiff, limit, damp, force, worn, beam, swallowed } =
      frame,
    { bendStiff, bendRest, bendLimit, bendDamp, moment, bent } = frame;
  // Bolts that rub and the air take the swing out of a standing bridge; what falls hardly feels them.
  const rub = frame.broken.length ? 0.15 : 1.2;
  for (let i = 0; i < frame.nodes; i++) {
    const wet = y[i] < bridgeSite.water ? 3 : rub;
    fx[i] = -wet * mass[i] * vx[i];
    fy[i] = -mass[i] * (gravity + wet * vy[i]);
  }
  for (let s = 0; s < frame.pieces; s++) {
    const p = from[s],
      q = to[s],
      dx = x[q] - x[p],
      dy = y[q] - y[p],
      length = Math.sqrt(dx * dx + dy * dy) || 1e-9,
      ux = dx / length,
      uy = dy / length;
    let pull = stiff[s] * (length - rest[s]);
    if (pull > limit[s] || pull < -limit[s]) {
      const kept = pull > 0 ? limit[s] : -limit[s],
        gives = (pull - kept) / stiff[s];
      worn[s] += Math.abs(gives) / rest[s];
      swallowed[beam[s]] += Math.abs(gives) * limit[s];
      rest[s] += gives;
      pull = kept;
      if (worn[s] > tears.strain) {
        const b = frame.beam[s];
        frame.cause ??= pull > 0 ? 'pulled' : 'crushed';
        tear(frame, s, s === frame.first[b] ? 'from' : 'to');
        // Only the first tear counts: the rest of the beam springs back.
        worn[s] = 0;
      }
    }
    force[s] = pull;
    pull += damp[s] * ((vx[q] - vx[p]) * ux + (vy[q] - vy[p]) * uy);
    fx[p] += pull * ux;
    fy[p] += pull * uy;
    fx[q] -= pull * ux;
    fy[q] -= pull * uy;
    if (bendStiff[s] === 0) {
      continue;
    }
    const r = to[s + 1],
      ex = x[r] - x[q],
      ey = y[r] - y[q],
      long = Math.sqrt(ex * ex + ey * ey) || 1e-9,
      turn = Math.atan2(dx * ey - dy * ex, dx * ex + dy * ey),
      // How a push across each piece turns it: the arms of the moment.
      ax = -uy / length,
      ay = ux / length,
      bx = -ey / (long * long),
      by = ex / (long * long);
    let bend = bendStiff[s] * (turn - bendRest[s]);
    // What pulls or pushes along the beam leaves less for the bend.
    const most = bendLimit[s] * Math.max(0.15, 1 - Math.abs(force[s]) / limit[s]);
    if (bend > most || bend < -most) {
      const kept = bend > 0 ? most : -most,
        gives = (bend - kept) / bendStiff[s];
      bent[s] += Math.abs(gives);
      swallowed[beam[s]] += Math.abs(gives) * most;
      bendRest[s] += gives;
      bend = kept;
      if (bent[s] > tears.turn) {
        frame.cause ??= 'bent';
        tear(frame, s, 'to');
        continue;
      }
    }
    moment[s] = bend;
    bend +=
      bendDamp[s] *
      ((vx[r] - vx[q]) * bx + (vy[r] - vy[q]) * by - (vx[q] - vx[p]) * ax - (vy[q] - vy[p]) * ay);
    fx[p] -= bend * ax;
    fy[p] -= bend * ay;
    fx[q] += bend * (ax + bx);
    fy[q] += bend * (ay + by);
    fx[r] -= bend * bx;
    fy[r] -= bend * by;
  }
}

/** Moves the nodes on by a step. What reaches the ground lies on it, and slides only if it is steep or fast. */
function moveFrame(frame: BridgeFrame) {
  const { x, y, vx, vy, fx, fy, mass, fixed } = frame,
    dt = bridgeStep;
  for (let i = 0; i < frame.nodes; i++) {
    if (fixed[i] === 1) {
      continue;
    }
    vx[i] += (dt * fx[i]) / mass[i];
    if (fixed[i] === 2) {
      x[i] += dt * vx[i];
      if (x[i] < bridgeSite.span - ledge) {
        fixed[i] = 0;
      }
      continue;
    }
    vy[i] += (dt * fy[i]) / mass[i];
    x[i] += dt * vx[i];
    y[i] += dt * vy[i];
    if (y[i] < 0 && (x[i] < 0 || x[i] > bridgeSite.span)) {
      const past = x[i] < 0 ? x[i] : x[i] - bridgeSite.span;
      if (y[i] < past * Math.sign(past) * -1 || y[i] < -0.5) {
        x[i] -= past;
        vx[i] = 0;
        vy[i] *= 1 - 4 * dt;
        continue;
      }
    }
    // The ground carries the middle line of a beam half its height up; joints at the road's height are not yet on it.
    if (y[i] > 0.05) {
      continue;
    }
    const inside = x[i] >= 0 && x[i] <= bridgeSite.span,
      floor = groundAt(x[i]) + (inside ? 0.14 : 0);
    if (y[i] < floor) {
      const slope = inside ? (groundAt(x[i] + 0.1) - groundAt(x[i] - 0.1)) / 0.2 : 0,
        size = Math.sqrt(1 + slope * slope),
        tx = 1 / size,
        ty = slope / size,
        along = vx[i] * tx + vy[i] * ty,
        into = vy[i] * tx - vx[i] * ty,
        // Rough rock: what strikes it hard also stops along it.
        grip = 0.7 * (Math.max(0, -into) + bridgeGravity * dt),
        left = Math.sign(along) * Math.max(0, Math.abs(along) - grip);
      if (into < -softly) {
        frame.heard.push({
          kind: 'beam',
          step: frame.steps,
          x: x[i],
          energy: 0.5 * mass[i] * into ** 2,
          length: 4,
        });
      }
      y[i] = floor;
      vx[i] = left * tx;
      vy[i] = left * ty;
    }
  }
}

/** A truck: a stiff body on sprung axles, which drives by the grip of its wheels. */
export type Truck = {
  readonly mass: number;
  readonly turns: number;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  spin: number;
  /** How far its wheels have rolled, in radians. */
  rolled: number;
  /** `on` is the beam under it, -1 for the ground. */
  readonly wheels: { x: number; y: number; vx: number; vy: number; on: number }[];
  /** The step in which its body last struck the ground. */
  struck: number;
};
/** Metres from the middle of its weight: the axles, the wheels' size, how long the springs are, and the body's corners. */
export const truckShape = {
  axles: [-2.7, -1.5, 2.5],
  wheel: 0.5,
  hang: -0.75,
  corners: [
    [-3.7, -0.35],
    [3.7, -0.35],
    [-3.7, 1.5],
    [3.6, 1.5],
  ],
} as const;
const speed = 6,
  wheelMass = 450;

export function parkTruck(tonnes: number, x: number): Truck {
  const mass = 1000 * tonnes - truckShape.axles.length * wheelMass;
  return {
    mass,
    turns: (mass * (7.4 ** 2 + 1.9 ** 2)) / 12,
    x,
    y: truckShape.wheel - truckShape.hang,
    angle: 0,
    vx: 0,
    vy: 0,
    spin: 0,
    rolled: 0,
    wheels: truckShape.axles.map((axle) => ({ x: x + axle, y: truckShape.wheel, vx: 0, vy: 0, on: -1 })),
    struck: -Infinity,
  };
}

const tyre = { stiff: 3.5e6, damp: 4.5e4, grip: 0.8 } as const;

/** Moves the truck by a step and leaves its weight on the road; `frame` still waits for its own. */
function rollTruck(frame: BridgeFrame, truck: Truck) {
  const dt = bridgeStep,
    { x, y, vx, vy, fx, fy } = frame,
    c = Math.cos(truck.angle),
    s = Math.sin(truck.angle),
    load = (truck.mass * bridgeGravity) / truck.wheels.length,
    spring = load / 0.12,
    // Shock absorbers at a third of what would stop all swinging.
    shock = 0.66 * Math.sqrt((spring * truck.mass) / truck.wheels.length),
    // The motor pushes harder the slower it goes, as much as the tyres hold; once it has fallen, the brakes are on.
    going = truck.vx * c + truck.vy * s,
    drive =
      truck.mass *
      Math.max(-3, Math.min(3, 2.5 * ((truck.y < -1 || truck.x > bridgeSite.span + 20 ? 0 : speed) - going)));
  let forceX = 0,
    forceY = -truck.mass * bridgeGravity,
    twist = 0,
    onGround = 0;
  for (let k = 0; k < truck.wheels.length; k++) {
    const wheel = truck.wheels[k],
      axle = truckShape.axles[k],
      { hang } = truckShape,
      // Where the axle hangs when the springs bear nothing extra.
      armX = c * axle - s * hang,
      armY = s * axle + c * hang,
      gapX = wheel.x - truck.x - armX,
      gapY = wheel.y - truck.y - armY,
      gapVx = wheel.vx - truck.vx + truck.spin * armY,
      gapVy = wheel.vy - truck.vy - truck.spin * armX,
      up = gapY * c - gapX * s,
      along = gapX * c + gapY * s,
      upV = gapVy * c - gapVx * s,
      alongV = gapVx * c + gapVy * s,
      // Past 25 cm it sits on the stops.
      stop = up > 0.25 ? 12 * spring * (up - 0.25) : up < -0.3 ? 12 * spring * (up + 0.3) : 0,
      lift = load + spring * up + stop + shock * upV,
      hold = 3e6 * along + 4e4 * alongV,
      liftX = -lift * s + hold * c,
      liftY = lift * c + hold * s;
    forceX += liftX;
    forceY += liftY;
    twist += armX * liftY - armY * liftX;
    let wheelX = -liftX,
      wheelY = -liftY - wheelMass * bridgeGravity;
    // The deepest touch with the road or the ground.
    let deep = 0,
      nx = 0,
      ny = 1,
      at = -1,
      part = 0;
    const { wheel: radius } = truckShape;
    if (wheel.y < 1) {
      const floor = groundAt(wheel.x);
      if (floor < -1 && wheel.y < -0.8 && (wheel.x < radius || wheel.x > bridgeSite.span - radius)) {
        deep = wheel.x < radius ? radius - wheel.x : wheel.x - bridgeSite.span + radius;
        nx = wheel.x < radius ? 1 : -1;
        ny = 0;
      } else if (wheel.y - radius < floor && wheel.y > floor - 1) {
        const slope = floor < -1 ? (groundAt(wheel.x + 0.2) - groundAt(wheel.x - 0.2)) / 0.4 : 0,
          size = Math.sqrt(1 + slope * slope);
        deep = (floor + radius - wheel.y) / size;
        nx = -slope / size;
        ny = 1 / size;
      }
    }
    for (let b = 0; b < frame.road.length; b++) {
      for (let p = frame.road[b] ? frame.first[b] : frame.first[b + 1]; p < frame.first[b + 1]; p++) {
        const i = frame.from[p],
          j = frame.to[p],
          ex = x[j] - x[i],
          ey = y[j] - y[i],
          wx = wheel.x - x[i],
          wy = wheel.y - y[i];
        if (wx < -1.5 || wx > 2.5 || wy > 2 || wy < -2) {
          continue;
        }
        const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey))),
          ox = wx - t * ex,
          oy = wy - t * ey,
          far = Math.sqrt(ox * ox + oy * oy) || 1e-9;
        // The road's surface is the line of its joints.
        if (radius - far > deep) {
          deep = radius - far;
          nx = ox / far;
          ny = oy / far;
          at = p;
          part = t;
        }
      }
    }
    if (deep > 0) {
      onGround++;
      const on = at < 0 ? -1 : frame.beam[at];
      if (on !== wheel.on) {
        frame.heard.push({
          kind: 'axle',
          step: frame.steps,
          x: wheel.x,
          energy: 0.5 * wheelMass * going ** 2,
          length: 4,
        });
        wheel.on = on;
      }
      const i = at < 0 ? 0 : frame.from[at],
        j = at < 0 ? 0 : frame.to[at],
        roadX = at < 0 ? 0 : (1 - part) * vx[i] + part * vx[j],
        roadY = at < 0 ? 0 : (1 - part) * vy[i] + part * vy[j],
        press = Math.max(
          0,
          tyre.stiff * deep - tyre.damp * ((wheel.vx - roadX) * nx + (wheel.vy - roadY) * ny),
        ),
        most = tyre.grip * press,
        // Along the road, to the right.
        push = Math.max(-most, Math.min(most, drive / truck.wheels.length)),
        px = press * nx + push * ny,
        py = press * ny - push * nx;
      wheelX += px;
      wheelY += py;
      if (at >= 0) {
        fx[i] -= (1 - part) * px;
        fy[i] -= (1 - part) * py;
        fx[j] -= part * px;
        fy[j] -= part * py;
      }
    }
    const wet = wheel.y < bridgeSite.water ? 2 : 0;
    wheel.vx += dt * (wheelX / wheelMass - wet * wheel.vx);
    wheel.vy += dt * (wheelY / wheelMass - wet * wheel.vy);
    wheel.x += dt * wheel.vx;
    wheel.y += dt * wheel.vy;
  }
  for (const [cx, cy] of truckShape.corners) {
    const ax = c * cx - s * cy,
      ay = s * cx + c * cy,
      px = truck.x + ax,
      py = truck.y + ay;
    if (py > 0) {
      continue;
    }
    const floor = groundAt(px),
      sx = truck.vx - truck.spin * ay,
      sy = truck.vy + truck.spin * ax,
      wall = floor === 0 && py < -0.5;
    if (wall || py < floor) {
      const past = px < 0 ? px : px - bridgeSite.span,
        [nx, ny, deep] = wall ? [-Math.sign(past), 0, Math.abs(past)] : [0, 1, floor - py],
        into = sx * nx + sy * ny,
        press = Math.max(0, 400 * truck.mass * deep - 28 * truck.mass * into),
        slide = sy * nx - sx * ny,
        rub = -Math.max(-0.6 * press, Math.min(0.6 * press, 3 * truck.mass * slide)),
        pushX = press * nx - rub * ny,
        pushY = press * ny + rub * nx;
      forceX += pushX;
      forceY += pushY;
      twist += ax * pushY - ay * pushX;
      if (into < -softly && (frame.steps - truck.struck) * dt > 0.2) {
        truck.struck = frame.steps;
        frame.heard.push({
          kind: 'truck',
          step: frame.steps,
          x: px,
          energy: 0.5 * truck.mass * into ** 2,
          length: 4,
        });
      }
    }
  }
  const wet = truck.y < bridgeSite.water ? 1.5 : 0;
  truck.vx += dt * (forceX / truck.mass - wet * truck.vx);
  truck.vy += dt * (forceY / truck.mass - wet * truck.vy);
  truck.spin += dt * (twist / truck.turns - wet * truck.spin);
  truck.x += dt * truck.vx;
  truck.y += dt * truck.vy;
  truck.angle += dt * truck.spin;
  truck.rolled += onGround ? (dt * going) / truckShape.wheel : 0;
}

/** Runs the bridge, and the truck on it, for a number of steps. Its weight comes on within the first 0.4 s. */
export function runBridge(frame: BridgeFrame, truck: Truck | undefined, steps: number) {
  for (let k = 0; k < steps; k++) {
    loadFrame(frame, bridgeGravity * Math.min(1, frame.steps * bridgeStep * 2.5));
    if (truck) {
      rollTruck(frame, truck);
    }
    moveFrame(frame);
    frame.steps++;
  }
}

/**
 * How near a piece is to its end, from -1 (pushed) to 1 (pulled), without its bend. A pushed beam ends when it
 * buckles, if that comes before the steel gives.
 */
export const pieceLoad = (frame: BridgeFrame, s: number) =>
  frame.force[s] > 0
    ? frame.force[s] / frame.limit[s]
    : frame.force[s] / Math.min(frame.limit[s], frame.buckles[frame.beam[s]]);

/** How a crossing stands: the bridge as drawn, a truck under way, and the ways it ends. */
export type BridgeState = 'drawn' | 'crossing' | 'held' | 'broke' | 'folded' | 'gap' | 'stuck';
/** A frame never owes more seconds: a slow machine shows a slower bridge, not another one. */
const mostSeconds = 0.05,
  /** Where a truck waits, and the seconds without half a metre of progress after which it is stuck. */
  waits = -2.4,
  patience = 4;

/** One valley and the trucks that try its bridges, one after the other. All that happens is counted in steps, never in frames. */
export function createBridgeRun(drawn: readonly BridgeBeam[]) {
  let beams = drawn,
    frame = buildFrame(beams),
    round = 0,
    truck = parkTruck(truckLoads[0], waits),
    state: BridgeState = 'drawn',
    owed = 0,
    reached = { x: waits, step: 0 };
  /** The heaviest truck each bridge has carried, so that Undo brings it back too. */
  const carried = new Map<string, number>(),
    best = () => carried.get(JSON.stringify(beams));
  const set = (next: BridgeState) => {
    frame = buildFrame(beams);
    truck = parkTruck(truckLoads[round], waits);
    reached = { x: waits, step: 0 };
    owed = 0;
    state = next;
  };
  const judge = () => {
    if (frame.broken.length) {
      state = 'broke';
    } else if (truck.y < -2) {
      const road = beams.filter(carriesRoad).reduce((sum, beam) => sum + beamLength(beam), 0);
      state = road < bridgeSite.span ? 'gap' : 'folded';
    } else if (truck.x > bridgeSite.span + 5) {
      state = 'held';
      carried.set(JSON.stringify(beams), Math.max(best() ?? 0, truckLoads[round]));
    } else if (truck.x > reached.x + 0.5) {
      reached = { x: truck.x, step: frame.steps };
    } else if ((frame.steps - reached.step) * bridgeStep > patience) {
      state = 'stuck';
    }
  };
  const take = (steps: number) => {
    for (let k = 0; k < steps && state !== 'drawn'; k++) {
      runBridge(frame, truck, 1);
      if (state === 'crossing') {
        judge();
      }
    }
  };
  /** Heavier after a truck that got across. */
  const heavier = () => {
    round = Math.min(truckLoads.length - 1, round + Number(state === 'held'));
  };
  return {
    get frame() {
      return frame;
    },
    get truck() {
      return truck;
    },
    get state() {
      return state;
    },
    get tonnes() {
      return truckLoads[round];
    },
    get best() {
      return best();
    },
    /** Shows a changed bridge as it was drawn, still, with the truck waiting. */
    draw(next: readonly BridgeBeam[]) {
      heavier();
      beams = next;
      set('drawn');
    },
    /**
     * Sends the next truck over the bridge as it was drawn. A bridge that failed
     * and has carried nothing yet gets a lighter one.
     */
    drive() {
      const failed = state !== 'drawn' && state !== 'crossing' && state !== 'held';
      heavier();
      if (failed && best() === undefined) {
        round = Math.max(0, round - 1);
      }
      set('crossing');
    },
    advance(seconds: number) {
      if (state === 'drawn') {
        return 0;
      }
      owed = Math.min(mostSeconds, owed + seconds);
      const steps = Math.floor(owed / bridgeStep + 1e-6);
      owed -= steps * bridgeStep;
      take(steps);
      return steps;
    },
  };
}
