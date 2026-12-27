import { chamberAt, crownAt, cylinder, grooveDepth, spirals, wheel } from '../model/compressor-rooms';
import type { CompressorKind } from '../model/heat-pump';
import { cutaway } from '../model/heat-pump-scene';

/**
 * The metal of each compressor and of its two pipes, as the gas in it feels it (compressor-gas.ts): what is in the way,
 * what moves and pushes, and what opens. It is the metal that the picture shows (fields/field-heat-pump.wgsl). Lengths
 * are the machine's units from the compressor's middle, y downwards.
 */
const { compressor: at, coil, warm, cold, pipe } = cutaway;
const full = 2 * Math.PI;
const lengthOf = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy);
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
/** How near to metal the middle of a particle comes. */
export const near = 1.4;
/** Both pipes: their middle, where they end at the coils, how far above and below they run there, and half their width. */
export const pipes = {
  x: at.pipe - at.x,
  mouth: coil.right - at.x,
  low: cold - at.y,
  high: at.y - warm,
  corner: pipe.corner,
  halfLow: pipe.low - 4,
  halfHigh: pipe.high - 4,
} as const;
const chamber = at.scale * at.chamber,
  roller = at.scale * at.piston;

/** Where a particle is: in the pipe it came by, in a room of the compressor or in the pipe it leaves by. From `pocket` on each of a scroll's pockets counts for itself. */
export const gasPlaces = { suction: 0, behind: 1, ahead: 2, pressed: 3, pocket: 4 } as const;
const { suction, behind, ahead, pressed, pocket } = gasPlaces;

/** One particle on its way: the metal corrects it. */
export type Body = { x: number; y: number; vx: number; vy: number; place: number; oldY: number };
/** Metal at this distance, which pushes along (nx, ny). */
export type Feel = (distance: number, nx: number, ny: number) => void;
/** What the metal knows of the gas: particles a second that go through, how dense they usually are, how fast pressure spreads, and by place how many particles there are and how dense they are, for the pipes where they meet the compressor. */
export type GasThere = Readonly<{
  flow: number;
  usual: number;
  sound: number;
  count: Float64Array;
  dense: Float64Array;
}>;
export type Metal = Readonly<{
  /** Square units that a turn takes in. */
  room: number;
  /** The place where gas is squeezed as one room; undefined where there are several. */
  squeezes?: number;
  /** How stiff its gas is drawn, against a rolling piston's: in small rooms with narrow ways it has to be stiffer. */
  stiff: number;
  /** Sets everything for this turn, at so many turns a second. */
  set: (turn: number, rate: number) => void;
  /** Lets the flaps follow the pressure on their two sides. */
  flaps: (gas: GasThere, seconds: number) => void;
  /** How far the inlet and the outlet stand open. */
  open: () => readonly [number, number];
  /** Where gas can be there; undefined in metal. */
  placeAt: (x: number, y: number) => number | undefined;
  /** Keeps it out of the metal, on the side it was on. */
  keep: (body: Body) => void;
  feel: (body: Body, feel: Feel) => void;
  /** Whether there is metal between two places. */
  parted: (one: number, other: number) => boolean;
  /** Moves gas that no room squeezes: a wheel's. */
  drive?: (body: Body, seconds: number) => void;
}>;

/** Gas that moves away from the metal slower than the metal comes takes its speed. */
function stop(body: Body, nx: number, ny: number, comes = 0) {
  const lacks = comes - body.vx * nx - body.vy * ny;
  if (lacks > 0) {
    body.vx += lacks * nx;
    body.vy += lacks * ny;
  }
}

/** Which way out of the pipe's middle line a place lies, and how far. */
const line = { nx: 0, ny: 0, off: 0 };
function offLine({ x, y, place }: Body) {
  const low = place === suction,
    far = low ? pipes.low : pipes.high,
    sign = low ? 1 : -1,
    cx = pipes.x - pipes.corner,
    cy = far - pipes.corner,
    down = sign * y;
  if (down < cy) {
    line.nx = 1;
    line.ny = 0;
    line.off = x - pipes.x;
  } else if (x < cx) {
    line.nx = 0;
    line.ny = sign;
    line.off = down - far;
  } else {
    const r = lengthOf(x - cx, down - cy) || 1e-6;
    line.nx = (x - cx) / r;
    line.ny = (sign * (down - cy)) / r;
    line.off = r - pipes.corner;
  }
}
const halfOf = (place: number) => (place === suction ? pipes.halfLow : pipes.halfHigh);
function keepInPipe(body: Body) {
  offLine(body);
  const { nx, ny, off } = line,
    past = Math.abs(off) - halfOf(body.place) + near;
  if (past > 0) {
    const side = Math.sign(off);
    body.x -= side * past * nx;
    body.y -= side * past * ny;
    stop(body, -side * nx, -side * ny);
  }
  if (body.x < pipes.mouth + near) {
    body.x = pipes.mouth + near;
    body.vx = Math.max(0, body.vx);
  }
}
function feelPipe(body: Body, feel: Feel) {
  offLine(body);
  const half = halfOf(body.place);
  feel(half - line.off, -line.nx, -line.ny);
  feel(half + line.off, line.nx, line.ny);
  feel(body.x - pipes.mouth, 1, 0);
}
/** Whether a place lies in one of the pipes, past the compressor. */
function pipeAt(x: number, y: number) {
  const body = { x, y, vx: 0, vy: 0, place: y > 0 ? suction : pressed, oldY: y };
  if (x < pipes.mouth + near) {
    return;
  }
  offLine(body);
  return Math.abs(line.off) < halfOf(body.place) - near ? body.place : undefined;
}
/** Spring steel follows in about this many seconds. */
const springs = 0.055;
const swing = (open: number, wants: boolean, seconds: number) =>
  clamp(open + ((wants ? 1 : -1) * seconds) / springs, 0, 1);

/** Room between the rolling piston and the wall, so far round from where they touch. */
const arm = chamber - roller;
const gapAt = (away: number) =>
  chamber - arm * Math.cos(away) - Math.sqrt(roller ** 2 - (arm * Math.sin(away)) ** 2);
/** Square units in a rolling piston's chamber. */
export const chamberRoom = Math.PI * (chamber ** 2 - roller ** 2);
/** The share of its room from where it touches the wall to this part of a round on. */
const shares = new Float64Array(361);
for (let k = 1; k <= 360; k++) {
  const inner = chamber - gapAt((full * (k - 0.5)) / 360);
  shares[k] = shares[k - 1] + (full * (chamber ** 2 - inner ** 2)) / 720 / chamberRoom;
}
export function shareOf(round: number) {
  const k = clamp(360 * round, 0, 359.999),
    n = Math.floor(k);
  return shares[n] + (k - n) * (shares[n + 1] - shares[n]);
}
/** Angles of the pipes' edges on the chamber's wall, from the vane. */
const edges = (half: number) =>
  [pipes.x + half, pipes.x - half].map((x) => Math.acos(Math.min(1, x / chamber))) as [number, number];
const [inFrom, inTo] = edges(pipes.halfLow),
  [outFrom, outTo] = edges(pipes.halfHigh);
/** A groove from the outlet to the vane lets the last gas out; what it holds stays behind. */
const groove = at.scale * grooveDepth;
/** The room ahead of the roller at a turn, the groove with it. */
export const roomAhead = (turn: number) =>
  chamberRoom * (1 - shareOf(turn)) + outFrom * (chamber + groove / 2) * groove;

function rolling(): Metal {
  const vane = at.scale * 6;
  /** From here on a particle fits between the roller and the wall. */
  let [low, high] = [0, Math.PI];
  for (let k = 0; k < 30; k++) {
    const middle = (low + high) / 2;
    if (gapAt(middle) < 2 * near) {
      low = middle;
    } else {
      high = middle;
    }
  }
  const fits = high;
  let turn = 0,
    touch = 0,
    mx = arm,
    my = 0,
    spin = 0,
    open = 0,
    wants = false;
  const roundOf = (angle: number) => (angle < 0 ? angle + full : angle);
  const lifted = (round: number) => open > 0 && round > touch;
  return {
    room: chamberRoom,
    squeezes: ahead,
    stiff: 1,
    set(now, rate) {
      turn = now;
      touch = full * now;
      mx = arm * Math.cos(touch);
      my = arm * Math.sin(touch);
      spin = full * rate;
    },
    flaps({ count, dense }, seconds) {
      const pressure = count[ahead] / roomAhead(turn);
      // It lifts when the room's pressure is above the pipe's, and falls back when it is well below.
      wants = turn < 1 - outFrom / full && turn > 0.2 && pressure > dense[pressed] * (wants ? 0.88 : 1);
      open = swing(open, wants, seconds);
    },
    open: () => [1, open],
    placeAt(x, y) {
      const r = lengthOf(x, y);
      if (r > chamber + near) {
        return pipeAt(x, y);
      }
      return r < chamber - near &&
        lengthOf(x - mx, y - my) > roller + near &&
        !(x > 0 && Math.abs(y) < vane + near)
        ? roundOf(Math.atan2(y, x)) > touch
          ? ahead
          : behind
        : undefined;
    },
    keep(body) {
      if (body.place === suction || body.place === pressed) {
        const r = lengthOf(body.x, body.y);
        if (r < chamber) {
          const round = roundOf(Math.atan2(body.y, body.x));
          if (body.place === suction || lifted(round)) {
            body.place = round > touch ? ahead : behind;
          } else {
            // The closed flap.
            const nx = body.x / r,
              ny = body.y / r;
            body.x = nx * (chamber + near);
            body.y = ny * (chamber + near);
            stop(body, nx, ny);
          }
        }
        if (body.place === suction || body.place === pressed) {
          keepInPipe(body);
          if (body.place === pressed && lengthOf(body.x, body.y) < chamber) {
            // Its side pressed it back to the flap.
            body.y = -Math.sqrt((chamber + near) ** 2 - body.x * body.x);
          }
        }
      }
      if (body.place === behind || body.place === ahead) {
        if (body.x > 0) {
          const side = body.oldY < 0 ? -1 : 1;
          if (body.y * side < vane + near) {
            body.y = side * (vane + near);
            stop(body, 0, side);
          }
        }
        let r = lengthOf(body.x, body.y),
          angle = Math.atan2(body.y, body.x),
          round = roundOf(angle);
        body.place = round > touch ? ahead : behind;
        const into = angle > inFrom && angle < inTo,
          grooved = angle < 0 && -angle <= outFrom;
        if (r > chamber - near && (into || (-angle > outFrom && -angle < outTo && lifted(round)))) {
          if (r > chamber) {
            const half = halfOf(into ? suction : pressed) - near;
            body.x = clamp(body.x, pipes.x - half, pipes.x + half);
            if (lengthOf(body.x, body.y) > chamber) {
              body.place = into ? suction : pressed;
            }
          }
        } else {
          const wall = chamber - near + (grooved ? groove : 0);
          const away = round - touch;
          if (!grooved && Math.abs(away) < fits) {
            // Where the roller touches the wall nothing fits between them: it is driven along.
            const side = away < 0 ? -1 : 1;
            round = touch + side * fits;
            const nx = Math.cos(round),
              ny = Math.sin(round);
            if (side > 0) {
              stop(body, -ny, nx, spin * chamber);
            } else {
              stop(body, ny, -nx, -spin * chamber);
            }
            r = Math.min(r, wall);
            body.x = r * nx;
            body.y = r * ny;
          }
          if (r > wall) {
            const nx = body.x / r,
              ny = body.y / r;
            body.x = wall * nx;
            body.y = wall * ny;
            stop(body, -nx, -ny);
          }
        }
      }
      if (lengthOf(body.x, body.y) < chamber + near) {
        const qx = body.x - mx,
          qy = body.y - my,
          q = lengthOf(qx, qy) || 1e-6;
        if (q < roller + near) {
          const nx = qx / q,
            ny = qy / q;
          body.x = mx + nx * (roller + near);
          body.y = my + ny * (roller + near);
          // Its middle goes round.
          stop(body, nx, ny, spin * (mx * ny - my * nx));
        }
      }
    },
    feel(body, feel) {
      const { x, y, place } = body,
        r = lengthOf(x, y) || 1e-6;
      if (place === suction || place === pressed) {
        feelPipe(body, feel);
        if (place === pressed && r < 1.4 * chamber && !lifted(roundOf(Math.atan2(y, x)))) {
          feel(r - chamber, x / r, y / r);
        }
        return;
      }
      const angle = Math.atan2(y, x);
      if (
        !(angle > inFrom && angle < inTo) &&
        !(-angle > outFrom && -angle < outTo && place === ahead && open > 0)
      ) {
        feel(chamber + (angle < 0 && -angle <= outFrom ? groove : 0) - r, -x / r, -y / r);
      }
      const q = lengthOf(x - mx, y - my) || 1e-6;
      feel(q - roller, (x - mx) / q, (y - my) / q);
      if (x > 0) {
        const side = y < 0 ? -1 : 1;
        feel(side * y - vane, 0, side);
      }
    },
    // The roller or the vane, or the flap.
    parted: (one, other) =>
      one === pressed || other === pressed
        ? !(open > 0 && (one === ahead || other === ahead))
        : one !== suction && other !== suction,
  };
}

/** The cylinder lies between the crown and the head; behind the head each pipe widens to a room of its own. */
function piston(): Metal {
  const { scale } = at,
    head = scale * cylinder.head,
    plate = scale * (cylinder.head + 8),
    half = scale * cylinder.half,
    [portLow, portHigh] = [12, 38].map((y) => scale * y),
    shelf = scale * (cylinder.half + 10),
    middle = scale * 4,
    ends = chamber + 3,
    stroke = scale * (crownAt(0) - crownAt(0.5));
  let crown = 0,
    comes = 0,
    inlet = 0,
    outlet = 0,
    draws = false,
    lifts = false;
  const inPort = (down: number) => down > portLow && down < portHigh;
  /** The right-hand wall of the rooms behind the head. */
  const wallAt = (place: number, y: number) =>
    Math.max(pipes.x + halfOf(place), Math.sqrt(Math.max(0, chamber ** 2 - y * y)));
  return {
    // Less what stays in the dead space.
    room: 0.85 * 2 * half * stroke,
    squeezes: behind,
    stiff: 1.4,
    set(turn, rate) {
      crown = scale * crownAt(turn);
      comes = ((scale * crownAt(turn + 1e-3) - crown) / 1e-3) * rate;
    },
    flaps({ dense }, seconds) {
      const pressure = dense[behind];
      // Springs pull both shut, before gas goes back.
      draws = pressure < dense[suction] * (draws ? 0.94 : 0.88);
      lifts = pressure > dense[pressed] * (lifts ? 0.85 : 1.02);
      inlet = swing(inlet, draws, seconds);
      outlet = swing(outlet, lifts, seconds);
    },
    open: () => [inlet, outlet],
    placeAt(x, y) {
      const down = Math.abs(y),
        place = y > 0 ? suction : pressed;
      if (down > ends) {
        return pipeAt(x, y);
      }
      if (x > crown + near && x < head - near && down < half - near) {
        return behind;
      }
      return x < wallAt(place, y) - near &&
        (down > shelf + near ? x > pipes.x - halfOf(place) + near : x > plate + near && down > middle + near)
        ? place
        : undefined;
    },
    keep(body) {
      const down = Math.abs(body.y),
        side = body.place === suction || (body.place === behind && body.y > 0) ? 1 : -1;
      if (body.place !== behind) {
        if (down > ends) {
          keepInPipe(body);
          return;
        }
        const low = body.place === suction;
        let across = side * body.y;
        if (across < middle + near) {
          across = middle + near;
          stop(body, 0, side);
        }
        if (body.x < plate + near && across < shelf + near) {
          if (inPort(across) && (low || outlet > 0)) {
            if (body.x < plate) {
              across = clamp(across, portLow + near, portHigh - near);
            }
            if (low ? body.x < head + near && inlet === 0 : false) {
              body.x = head + near;
              stop(body, 1, 0);
            } else if (body.x < (low ? head : plate)) {
              body.place = behind;
            }
          } else if (plate + near - body.x < shelf + near - across) {
            body.x = plate + near;
            stop(body, 1, 0);
          } else {
            across = shelf + near;
            stop(body, 0, side);
          }
        } else if (across > shelf) {
          const left = pipes.x - halfOf(body.place) + near;
          if (body.x < left) {
            body.x = left;
            stop(body, 1, 0);
          }
        }
        const right = wallAt(body.place, across) - near;
        if (body.x > right) {
          body.x = right;
          stop(body, -1, 0);
        }
        body.y = side * across;
        if (body.place !== behind) {
          return;
        }
      }
      if (body.x > head - near) {
        if (inPort(down) && (side < 0 || inlet > 0)) {
          if (body.x > head) {
            body.y = side * clamp(Math.abs(body.y), portLow + near, portHigh - near);
            if (side > 0) {
              body.place = suction;
            } else if (outlet === 0 && body.x > plate - near) {
              body.x = plate - near;
              stop(body, -1, 0);
            } else if (body.x > plate) {
              body.place = pressed;
            }
          }
        } else {
          body.x = head - near;
          stop(body, -1, 0);
        }
      }
      if (Math.abs(body.y) > half - near) {
        body.y = Math.sign(body.y) * (half - near);
        stop(body, 0, -Math.sign(body.y));
      }
      if (body.x < crown + near) {
        body.x = crown + near;
        stop(body, 1, 0, comes);
      }
    },
    feel(body, feel) {
      const { x, y, place } = body,
        down = Math.abs(y),
        side = y < 0 ? -1 : 1;
      if (place !== behind && down > ends) {
        feelPipe(body, feel);
        return;
      }
      const ported = inPort(down);
      if (place === behind) {
        feel(x - crown, 1, 0);
        if (x > head) {
          feel(down - portLow, 0, side);
          feel(portHigh - down, 0, -side);
        } else {
          feel(half - down, 0, -side);
        }
        if (!ported) {
          feel(head - x, -1, 0);
        } else if (side < 0 ? outlet === 0 : inlet === 0) {
          feel((side < 0 ? plate : head) - x, -1, 0);
        }
        return;
      }
      feel(wallAt(place, y) - x, -1, 0);
      feel(down - middle, 0, side);
      if (x < plate && down < shelf) {
        feel(down - portLow, 0, side);
        feel(portHigh - down, 0, -side);
        if (inlet === 0) {
          feel(x - head, 1, 0);
        }
      } else if (down > shelf) {
        feel(x - pipes.x + halfOf(place), 1, 0);
        if (x < plate) {
          feel(down - shelf, 0, side);
        }
      } else if (!ported || (place === pressed && outlet === 0)) {
        feel(x - plate, 1, 0);
      } else if (place === suction && inlet === 0) {
        feel(x - head, 1, 0);
      }
    },
    parted: (one, other) =>
      one + other === suction + behind ? inlet === 0 : one + other === behind + pressed ? outlet === 0 : true,
  };
}

/** A pipe behind the machine between its middle and the pipe at its edge. */
const duct = (() => {
  const out = 66 * at.scale,
    long = lengthOf(pipes.x, out);
  return { out, half: at.scale * 13, dx: pipes.x / long, dy: out / long };
})();
/** Keeps gas in it; how far from its middle end it is. `side` is -1 above. */
function keepInDuct(body: Body, side: number) {
  const { dx, half } = duct,
    dy = side * duct.dy,
    off = -body.x * dy + body.y * dx,
    past = Math.abs(off) - half + near;
  if (past > 0) {
    const turned = Math.sign(off);
    body.x += turned * past * dy;
    body.y -= turned * past * dx;
    stop(body, turned * dy, -turned * dx);
  }
  return body.x * dx + body.y * dy;
}
function feelDuct({ x, y }: Body, side: number, feel: Feel) {
  const { dx, half } = duct,
    dy = side * duct.dy,
    off = -x * dy + y * dx;
  feel(half - off, dy, -dx);
  feel(half + off, -dy, dx);
}

/** Two spirals: gas lies between the outer side of one and the inner side of the other, in pockets that wind inwards. */
function scroll(): Metal {
  const { first, last } = spirals,
    base = at.scale * spirals.base,
    thick = at.scale * spirals.wall,
    circles = Math.PI * base - thick,
    wall = at.scale * chamberAt.scroll,
    port = at.scale * 15,
    round = full * base,
    fits = Math.acos(1 - (2 * near) / circles);
  let circled = 0,
    spin = 0,
    ux = 0,
    uy = 0;
  /** Along the standing spiral, how far outside its middle line, and between which walls. */
  const lies = { at: 0, off: 0, low: 0, high: 0, lowThere: false, highThere: false, inner: false, place: 0 };
  function find(x: number, y: number) {
    const wound = Math.sqrt(Math.max(0, (x * x + y * y) / (base * base) - 1)),
      off = Math.atan2(y, x) + Math.atan(wound) - wound,
      turned = off - full * Math.round(off / full);
    let winds = wound + turned,
      out = -base * turned;
    if (out < 0) {
      winds -= full;
      out += round;
    }
    const gap = circles * (1 + Math.sin(winds - circled)),
      moving = winds + Math.PI,
      there = moving <= last && moving >= first;
    lies.at = winds;
    lies.off = out;
    lies.inner = there && out > thick / 2 + gap + thick / 2;
    if (lies.inner) {
      lies.low = gap + 1.5 * thick;
      lies.high = round - thick / 2;
      lies.lowThere = true;
      lies.highThere = winds + full <= last && winds + full >= first;
    } else {
      lies.low = thick / 2;
      lies.high = thick / 2 + gap;
      lies.lowThere = winds >= first && winds <= last;
      lies.highThere = there;
      if (!there && out > round - thick / 2 - near && winds + full <= last && winds + full >= first) {
        lies.high = round - thick / 2;
        lies.highThere = true;
      }
    }
    // The pocket between two places where the walls touch.
    const own = lies.inner ? winds + full : winds,
      touch = circled + (lies.inner ? 0.5 : -0.5) * Math.PI,
      number = Math.floor((own - touch) / full),
      middle = touch + full * (number + 0.5);
    const outside =
      winds + Math.PI > last || (!(lies.lowThere && lies.highThere) && own > (first + last) / 2);
    lies.place =
      !outside && (middle - Math.PI < first || !lies.lowThere || !lies.highThere)
        ? ahead
        : middle + Math.PI > last || outside
          ? behind
          : pocket + 2 * (number + 4) + +lies.inner;
  }
  return {
    // Two pockets of a turn, as they close.
    room: 2 * (last - Math.PI) * full * base * circles,
    stiff: 1.2,
    set(turn, rate) {
      circled = -full * turn;
      spin = -full * rate;
      ux = -circles * Math.sin(circled) * spin;
      uy = circles * Math.cos(circled) * spin;
    },
    flaps: () => {},
    open: () => [1, 1],
    placeAt(x, y) {
      const r = lengthOf(x, y);
      if (r > wall + near) {
        return pipeAt(x, y);
      }
      find(x, y);
      const { off, low, high, lowThere, highThere, place } = lies;
      return r < wall - near && !(lowThere && off < low + near) && !(highThere && off > high - near)
        ? place
        : undefined;
    },
    keep(body) {
      if (body.place === pressed) {
        if (body.y < -duct.out) {
          keepInPipe(body);
        } else if (keepInDuct(body, -1) < 0) {
          body.place = ahead;
        }
        if (body.place === pressed) {
          return;
        }
      }
      let r = lengthOf(body.x, body.y);
      if (body.place === suction) {
        if (r > wall) {
          keepInPipe(body);
          return;
        }
      }
      if (r > wall - near) {
        if (body.y > 0 && Math.abs(body.x - pipes.x) < pipes.halfLow - near) {
          body.place = suction;
          return;
        }
        body.x *= (wall - near) / r;
        body.y *= (wall - near) / r;
        stop(body, -body.x / wall, -body.y / wall);
        r = wall - near;
      }
      find(body.x, body.y);
      body.place = lies.place;
      if (
        r < port &&
        body.x * duct.dx - body.y * duct.dy > 0 &&
        Math.abs(body.x * duct.dy + body.y * duct.dx) < duct.half - near
      ) {
        body.place = pressed;
        return;
      }
      const { low, high, lowThere, highThere, inner } = lies;
      let { at: winds, off } = lies;
      const narrow = lowThere && highThere && high - low < 2 * near;
      if (!narrow && !(lowThere && off < low + near) && !(highThere && off > high - near)) {
        return;
      }
      if (narrow) {
        // Where the walls touch nothing fits between them: it is driven along.
        const touch = circled + (inner ? 0.5 : -0.5) * Math.PI,
          away = winds - touch - full * Math.round((winds - touch) / full),
          side = away < 0 ? -1 : 1;
        winds += side * fits - away;
        const gap = circles * (1 + Math.sin(winds - circled));
        off = inner ? gap + 1.5 * thick + near : thick / 2 + near;
        if (side < 0) {
          stop(body, -Math.cos(winds), -Math.sin(winds), -spin * base * winds);
        }
      }
      const sin = Math.sin(winds),
        cos = Math.cos(winds);
      if (!narrow) {
        if (lowThere && off < low + near) {
          off = low + near;
          stop(body, sin, -cos, inner ? ux * sin - uy * cos : 0);
        } else {
          off = high - near;
          stop(body, -sin, cos, inner ? 0 : uy * cos - ux * sin);
        }
      }
      body.x = base * (cos + winds * sin) + off * sin;
      body.y = base * (sin - winds * cos) - off * cos;
    },
    feel(body, feel) {
      const { x, y, place } = body,
        r = lengthOf(x, y) || 1e-6;
      if (place === pressed) {
        if (y < -duct.out) {
          feelPipe(body, feel);
        } else {
          feelDuct(body, -1, feel);
        }
        return;
      }
      if (r > wall) {
        feelPipe(body, feel);
        return;
      }
      if (!(y > 0 && Math.abs(x - pipes.x) < pipes.halfLow)) {
        feel(wall - r, -x / r, -y / r);
      }
      find(x, y);
      const sin = Math.sin(lies.at),
        cos = Math.cos(lies.at);
      if (lies.lowThere) {
        feel(lies.off - lies.low, sin, -cos);
      }
      if (lies.highThere) {
        feel(lies.high - lies.off, -sin, cos);
      }
    },
    parted: (one, other) =>
      !(
        one + other === suction + behind ||
        (one + other === ahead + pressed && one !== suction && other !== suction)
      ),
  };
}

/**
 * A wheel throws gas outward faster than a picture can: in it and round it the gas goes as the flow through the machine
 * demands, and is as dense as that makes it. In the pipes it moves by its own pressure.
 */
function turbo(): Metal {
  const { scale } = at,
    [eye, rim, hub] = [wheel.eye, wheel.rim, 8].map((r) => scale * r),
    [narrow, wide] = wheel.housing.map((r) => scale * r),
    opens = scale * 50;
  let spin = 0,
    through = 0,
    usual = 1,
    tight = 1,
    drawn = 1,
    sound = 1;
  /** Gas takes the wheel's speed at this rate, 1/s. */
  const grip = 40;
  const wallAt = (angle: number) => {
    const part = (wheel.outlet - angle) / full;
    return narrow + (part - Math.floor(part)) * (wide - narrow);
  };
  const outlet = (x: number, y: number) => y < -opens && Math.abs(x - pipes.x) < pipes.halfHigh - near;
  return {
    room: Math.PI * (scale * 88) ** 2 - Math.PI * rim ** 2,
    stiff: 1,
    set(_, rate) {
      spin = full * rate;
    },
    flaps(gas) {
      through = gas.flow;
      usual = gas.usual;
      sound = gas.sound;
      tight = Math.max(1, gas.dense[pressed] / usual);
      drawn = Math.min(1.2, gas.dense[suction] / usual);
    },
    open: () => [1, 1],
    placeAt(x, y) {
      const r = lengthOf(x, y);
      if (r > chamber + near) {
        return pipeAt(x, y);
      }
      return r > hub + near && r < wallAt(Math.atan2(y, x)) - near ? behind : undefined;
    },
    keep(body) {
      if (body.place === suction) {
        if (body.y > duct.out) {
          keepInPipe(body);
        } else if (keepInDuct(body, 1) < 0.7 * eye) {
          body.place = behind;
        }
        return;
      }
      if (body.place === pressed) {
        keepInPipe(body);
        // What has left stays out: behind it more is coming.
        const out = chamber * chamber - body.x * body.x;
        if (body.y * body.y < out) {
          body.y = -Math.sqrt(out);
          stop(body, 0, -1);
        }
        return;
      }
      const r = lengthOf(body.x, body.y) || 1e-6,
        wall = wallAt(Math.atan2(body.y, body.x)) - near;
      if (r > wall) {
        if (outlet(body.x, body.y)) {
          if (r > chamber) {
            body.place = pressed;
          }
          return;
        }
        body.x *= wall / r;
        body.y *= wall / r;
        stop(body, -body.x / wall, -body.y / wall);
      } else if (r < hub + near) {
        body.x *= (hub + near) / r;
        body.y *= (hub + near) / r;
      }
    },
    feel(body, feel) {
      const { x, y, place } = body;
      if (place === suction && y < duct.out) {
        feelDuct(body, 1, feel);
      } else if (place !== behind) {
        feelPipe(body, feel);
      } else {
        const r = lengthOf(x, y) || 1e-6;
        if (!outlet(x, y)) {
          feel(wallAt(Math.atan2(y, x)) - r, -x / r, -y / r);
        }
        feel(r - hub, x / r, y / r);
      }
    },
    // The pipe that brings gas lies behind the machine.
    parted: (one, other) => one === suction || other === suction,
    drive(body, seconds) {
      const { x, y, place } = body,
        firm = Math.min(1, grip * seconds);
      let vx: number, vy: number;
      if (place === suction && y < duct.out) {
        // Slower when the pipe before it runs empty.
        const pace = (through / usual / (2 * duct.half)) * drawn ** 6;
        vx = -pace * duct.dx;
        vy = -pace * duct.dy;
      } else if (place === behind) {
        const r = lengthOf(x, y) || 1e-6,
          inside = r < rim,
          wall = wallAt(Math.atan2(y, x)),
          // Half of the pressure comes from the wheel, the other half as the gas slows down round it.
          rises = Math.log(tight) / 2 / (inside ? rim - eye : wall - rim),
          dense =
            usual * Math.exp(inside ? rises * Math.max(0, r - eye) : Math.log(tight) / 2 + rises * (r - rim)),
          out = through / (full * r * dense),
          about = -spin * (inside ? r : (0.5 * rim * rim) / r) + (inside ? wheel.lean * out : 0);
        // The blades push against the pressure that they build, and hold the gas on its way round.
        const push = r > eye ? sound * sound * rises : 0,
          goes = out + (push - (about * about) / r) / grip;
        vx = (goes * x - about * y) / r;
        vy = (goes * y + about * x) / r;
      } else {
        return;
      }
      body.vx += (vx - body.vx) * firm;
      body.vy += (vy - body.vy) * firm;
    },
  };
}

export const metalOf = (kind: CompressorKind): Metal => ({ rolling, piston, scroll, turbo })[kind]();
