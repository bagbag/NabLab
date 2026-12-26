import type { MagnetPiece } from './magnet-table';

// What the pieces on a magnet table do to each other, in table units. All of it comes in pairs, what one gets the other
// gives, so nothing pushes itself along.

/** Along the table, and round the middle of a piece. */
export type Pull = { x: number; y: number; turn: number };
/** From the magnets' field to the table's pushes: two magnets at Strength 1 find each other from half their length. */
export const push = 900;
/** Poles closer than this pull no harder; they lie as deep in the ends, or magnets that touch would hold on to nothing. */
const blunt = 0.02;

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

/**
 * What magnets do to each other, as the force and turning force on each: the poles on their end faces pull and push in
 * pairs. Outside a magnet its poles make the same field as `barMagnetField`; in pairs, what one gets the other gives, so
 * touching magnets cannot push themselves along.
 */
export function magnetPulls(magnets: readonly MagnetPiece[]): Pull[] {
  const points = 6,
    poles = magnets.map((piece) => {
      const cos = Math.cos(piece.rotation),
        sin = Math.sin(piece.rotation),
        reach = piece.halfX - Math.min(blunt, 0.25 * piece.halfX);
      return [1, -1].flatMap((end) =>
        Array.from({ length: points }, (_, k) => {
          const across = ((2 * k + 1) / points - 1) * piece.halfY;
          return {
            x: end * reach * cos - across * sin,
            y: end * reach * sin + across * cos,
            // Set in, but as strong from afar.
            pole: (end * piece.strength * 2 * piece.halfY * piece.halfX) / (reach * points),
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

/** The stretches of an outline: middles, normals out of the iron, and half lengths. */
type Panels = Readonly<{
  x: Float64Array;
  y: Float64Array;
  nx: Float64Array;
  ny: Float64Array;
  half: Float64Array;
}>;
/** A piece of iron: its outline in its own frame and on the table, and the magnetism on each stretch of it. */
export type Iron = {
  readonly shape: string;
  readonly own: Panels;
  readonly placed: Panels;
  /** What turns the field that comes in through each panel into the charge on every one, row by row. */
  readonly answer: Float64Array;
  readonly charges: Float64Array;
};

const panels = (n: number): Panels => ({
  x: new Float64Array(n),
  y: new Float64Array(n),
  nx: new Float64Array(n),
  ny: new Float64Array(n),
  half: new Float64Array(n),
});

/**
 * Points round a piece, clockwise on the screen: finer towards corners, where the magnetism gathers, and a little inside
 * the edge, where pieces touch.
 */
function outlineOf({ kind, halfX, halfY }: MagnetPiece): (readonly [number, number])[] {
  const inset = Math.min(0.003, 0.2 * halfY),
    [a, b] = [halfX - inset, halfY - inset];
  if (kind === 'disc') {
    return Array.from({ length: 36 }, (_, k) => [
      a * Math.cos((k * Math.PI) / 18),
      a * Math.sin((k * Math.PI) / 18),
    ]);
  }
  const side = (along: number, across: number) => {
    const count = Math.max(6, Math.min(14, Math.round((2 * along) / 0.04)));
    return Array.from(
      { length: count },
      (_, k) => [-along * Math.cos((k * Math.PI) / count), -across] as const,
    );
  };
  const [long, short] = [side(a, b), side(b, a)];
  return [
    ...long,
    ...short.map(([x, y]) => [-y, x] as const),
    ...long.map(([x, y]) => [-x, -y] as const),
    ...short.map(([x, y]) => [y, -x] as const),
  ];
}

/** The field at the middle of every panel of `to`, row by row, from a charge of 1 spread evenly over each of `from`. */
function between(to: Panels, from: Panels): readonly [Float64Array, Float64Array] {
  const n = to.x.length,
    m = from.x.length,
    [fx, fy] = [new Float64Array(n * m), new Float64Array(n * m)];
  for (let j = 0; j < m; j++) {
    const [px, py, nx, ny, half] = [from.x[j], from.y[j], from.nx[j], from.ny[j], from.half[j]],
      near = 16 * half * half,
      k = 1 / (8 * Math.PI * half);
    for (let i = 0; i < n; i++) {
      const dx = to.x[i] - px,
        dy = to.y[i] - py,
        square = dx * dx + dy * dy,
        at = i * m + j;
      if (square > near) {
        fx[at] = dx / (2 * Math.PI * square);
        fy[at] = dy / (2 * Math.PI * square);
      } else if (square > 0) {
        const out = dx * nx + dy * ny,
          along = dy * nx - dx * ny,
          l = along + half,
          r = along - half,
          side = k * Math.log((l * l + out * out + 1e-14) / (r * r + out * out + 1e-14)),
          up = Math.abs(out) < 1e-9 ? 0 : 2 * k * (Math.atan(l / out) - Math.atan(r / out));
        fx[at] = up * nx - side * ny;
        fy[at] = up * ny + side * nx;
      }
      // On the panel itself the field has two sides; the iron's rule asks for their mean, which is 0.
    }
  }
  return [fx, fy];
}

/**
 * Iron carries magnetism only on its outline. How much follows from the field through it, which is `permeability` times
 * weaker inside than out: on each panel the charge is 2 (mu - 1) / (mu + 1) times the field through it, its neighbours'
 * share included. Those equations hold the shape alone, so they are solved once.
 */
export function ironOf(
  shape: string,
  points: readonly (readonly [number, number])[],
  permeability: number,
): Iron {
  const n = points.length,
    own = panels(n),
    gain = (2 * (permeability - 1)) / (permeability + 1);
  points.forEach(([x, y], k) => {
    const [x2, y2] = points[(k + 1) % n],
      length = Math.hypot(x2 - x, y2 - y);
    own.x[k] = (x + x2) / 2;
    own.y[k] = (y + y2) / 2;
    own.nx[k] = (y2 - y) / length;
    own.ny[k] = (x - x2) / length;
    own.half[k] = length / 2;
  });
  const round = own.half.reduce((sum, half) => sum + 2 * half, 0),
    [fx, fy] = between(own, own),
    through = fx.map((x, at) => x * own.nx[Math.floor(at / n)] + fy[at] * own.ny[Math.floor(at / n)]);
  // Half of what a charge on the outline sends out goes outwards. What the flat panels miss of that is the bend within
  // the charge's own panel.
  for (let j = 0; j < n; j++) {
    let sent = 0;
    for (let i = 0; i < n; i++) {
      sent += 2 * own.half[i] * through[i * n + j];
    }
    through[j * n + j] = (0.5 - sent) / (2 * own.half[j]);
  }
  const rows = points.map((_, i) => {
    const row = new Float64Array(2 * n);
    for (let j = 0; j < n; j++) {
      // As much north as south: the last term pins the sum, which the rule alone leaves nearly open.
      row[j] = (i === j ? 0.5 / own.half[i] : 0) - gain * through[i * n + j] + 1 / round;
    }
    row[n + i] = gain;
    return row;
  });
  for (let k = 0; k < n; k++) {
    for (let i = k + 1; i < n; i++) {
      if (Math.abs(rows[i][k]) > Math.abs(rows[k][k])) {
        [rows[k], rows[i]] = [rows[i], rows[k]];
      }
    }
    const pivot = rows[k],
      scale = 1 / pivot[k];
    for (let j = k; j < 2 * n; j++) {
      pivot[j] *= scale;
    }
    rows.forEach((row, i) => {
      const share = row[k];
      for (let j = k; i !== k && j < 2 * n; j++) {
        row[j] -= share * pivot[j];
      }
    });
  }
  const answer = new Float64Array(n * n);
  rows.forEach((row, i) => answer.set(row.subarray(n), i * n));
  return { shape, own, placed: { ...panels(n), half: own.half }, answer, charges: new Float64Array(n) };
}

/**
 * Magnetises the iron in the magnets' field and each other's, and gives the pull on every piece, in the order of `irons`
 * and then `magnets`. `memory` keeps each piece's iron from step to step.
 */
export function ironPulls(
  irons: readonly MagnetPiece[],
  magnets: readonly MagnetPiece[],
  permeability: number,
  memory: Map<string, Iron>,
): Pull[] {
  const pieces = [...irons, ...magnets],
    total = pieces.map(() => ({ x: 0, y: 0, turn: 0 }));
  if (permeability <= 1 || !magnets.length) {
    return total;
  }
  const bodies = irons.map((piece) => {
    const shape = [piece.kind, piece.halfX, piece.halfY, permeability].join(' ');
    let iron = memory.get(piece.id);
    if (iron?.shape !== shape) {
      memory.set(piece.id, (iron = ironOf(shape, outlineOf(piece), permeability)));
    }
    const { own, placed } = iron,
      cos = Math.cos(piece.rotation),
      sin = Math.sin(piece.rotation);
    for (let k = 0; k < own.x.length; k++) {
      placed.x[k] = piece.x + own.x[k] * cos - own.y[k] * sin;
      placed.y[k] = piece.y + own.x[k] * sin + own.y[k] * cos;
      placed.nx[k] = own.nx[k] * cos - own.ny[k] * sin;
      placed.ny[k] = own.nx[k] * sin + own.ny[k] * cos;
    }
    return iron;
  });
  const fromMagnets = bodies.map(({ placed }) =>
      magnets.map((magnet) => Array.from(placed.x, (x, k) => barMagnetField(magnet, x, placed.y[k]))),
    ),
    // Iron only matters to iron close by: half a table unit off it adds under a fiftieth to the field.
    fromIrons = bodies.map((to, i) =>
      bodies.map((from, j) => {
        const [a, b] = [irons[i], irons[j]],
          reach = Math.hypot(a.halfX, a.halfY) + Math.hypot(b.halfX, b.halfY);
        return i !== j && Math.hypot(a.x - b.x, a.y - b.y) < reach + 0.5
          ? between(to.placed, from.placed)
          : undefined;
      }),
    );
  // One piece is solved at once; several magnetise each other, a round at a time from where the last step left them.
  for (let round = 0; round < (bodies.length > 1 ? 3 : 1); round++) {
    bodies.forEach(({ placed: { nx, ny }, answer, charges }, i) => {
      const n = nx.length,
        through = new Float64Array(n);
      for (const field of fromMagnets[i]) {
        for (let k = 0; k < n; k++) {
          through[k] += field[k][0] * nx[k] + field[k][1] * ny[k];
        }
      }
      fromIrons[i].forEach((field, j) => {
        const other = bodies[j].charges,
          m = other.length;
        for (let k = 0; field && k < n; k++) {
          for (let l = 0; l < m; l++) {
            through[k] += other[l] * (field[0][k * m + l] * nx[k] + field[1][k * m + l] * ny[k]);
          }
        }
      });
      let extra = 0;
      for (let k = 0; k < n; k++) {
        charges[k] = 0;
        for (let l = 0; l < n; l++) {
          charges[k] += answer[k * n + l] * through[l];
        }
        extra += charges[k] / n;
      }
      for (let k = 0; k < n; k++) {
        charges[k] -= extra;
      }
    });
  }
  /** Pulls `a` at a point and `b` the other way. */
  const give = (a: number, b: number, x: number, y: number, fx: number, fy: number) => {
    for (const [k, sign] of [
      [a, 1],
      [b, -1],
    ] as const) {
      total[k].x += sign * fx;
      total[k].y += sign * fy;
      total[k].turn += sign * ((x - pieces[k].x) * fy - (y - pieces[k].y) * fx);
    }
  };
  bodies.forEach(({ placed: { x, y }, charges }, i) => {
    for (let k = 0; k < charges.length; k++) {
      const charge = push * charges[k];
      fromMagnets[i].forEach((field, j) =>
        give(i, irons.length + j, x[k], y[k], charge * field[k][0], charge * field[k][1]),
      );
      fromIrons[i].forEach((field, j) => {
        if (field) {
          const other = bodies[j].charges,
            m = other.length;
          let [fx, fy] = [0, 0];
          for (let l = 0; l < m; l++) {
            fx += other[l] * field[0][k * m + l];
            fy += other[l] * field[1][k * m + l];
          }
          // Counted from both sides, each half.
          give(i, j, x[k], y[k], (charge * fx) / 2, (charge * fy) / 2);
        }
      });
    }
  });
  return total;
}
