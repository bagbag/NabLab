import { cellStiffness } from '../runtime/plastic-solve';

type Level = Readonly<{
  nx: number;
  ny: number;
  /** Four numbers a cell on the two finest grids, 64 on the others. */
  cells: Float32Array;
  undo: Float32Array;
  asked: Float32Array;
  answer: Float32Array;
  last: Float32Array;
  pulled: Float32Array;
  /** The cells and nodes that hold anything. */
  live: { cells: Int32Array; nodes: Int32Array };
}>;
const highest = 2.45,
  lowest = highest / 6,
  middle = (highest + lowest) / 2,
  half = (highest - lowest) / 2;

/** fields/plastic-solve.wgsl on the processor, in the same single precision, so that rounds counted here hold there. */
export function plasticRest(nx: number, ny: number, poisson: number) {
  const stiff = new Float64Array(64);
  cellStiffness(poisson).forEach((four, at) => {
    const k = at >> 2,
      b = at & 3;
    four.forEach((v, n) => (stiff[8 * (2 * k + (n >> 1)) + 2 * b + (n & 1)] = v));
  });
  const levels: Level[] = [];
  for (let w = nx, h = ny; ; w /= 2, h /= 2) {
    const nodes = 4 * (w + 1) * (h + 1),
      plane = () => new Float32Array(nodes);
    levels.push({
      nx: w,
      ny: h,
      cells: new Float32Array((levels.length < 2 ? 4 : 64) * w * h),
      undo: plane(),
      asked: plane(),
      answer: plane(),
      last: plane(),
      pulled: plane(),
      live: { cells: new Int32Array(), nodes: new Int32Array() },
    });
    if (w % 2 || h % 2 || Math.min(w, h) <= 6) {
      break;
    }
  }
  const [fine] = levels,
    count = fine.undo.length,
    shift = new Float32Array(count),
    load = new Float32Array(count),
    way = new Float32Array(count),
    pulled = new Float32Array(count),
    gain = [0, 0];

  const pull = (level: number, of: Float32Array, to: Float32Array) => {
    const { nx: w, cells, live } = levels[level],
      up = 4 * (w + 1);
    for (const k of live.nodes) {
      to[k] = to[k + 1] = to[k + 2] = to[k + 3] = 0;
    }
    for (const e of live.cells) {
      const a = 4 * (e + Math.floor(e / w)),
        b = a + 4,
        c = a + up,
        d = c + 4;
      for (let s = 0; s < 4; s += 2) {
        if (level < 2) {
          // Differences, so that a shift of everything pulls on nothing.
          const x = of[a + s],
            y = of[a + s + 1],
            bx = of[b + s] - x,
            by = of[b + s + 1] - y,
            cx = of[c + s] - x,
            cy = of[c + s + 1] - y,
            dx = of[d + s] - x,
            dy = of[d + s + 1] - y,
            there = cells[4 * e],
            row = (r: number) =>
              there *
              (stiff[r + 2] * bx +
                stiff[r + 3] * by +
                stiff[r + 4] * cx +
                stiff[r + 5] * cy +
                stiff[r + 6] * dx +
                stiff[r + 7] * dy),
            px = row(16),
            py = row(24),
            qx = row(32),
            qy = row(40),
            rx = row(48),
            ry = row(56);
          to[a + s] -= px + qx + rx;
          to[a + s + 1] -= py + qy + ry;
          to[b + s] += px;
          to[b + s + 1] += py;
          to[c + s] += qx;
          to[c + s + 1] += qy;
          to[d + s] += rx;
          to[d + s + 1] += ry;
          const h = cells[4 * e + 1] / 4,
            m = cells[4 * e + 2] / 4,
            v = cells[4 * e + 3] / 4;
          if (h || v) {
            for (let k = 0; k < 4; k++) {
              const n = (k & 2 ? c : a) + (k & 1 ? 4 : 0) + s;
              to[n] += h * of[n] + m * of[n + 1];
              to[n + 1] += m * of[n] + v * of[n + 1];
            }
          }
        } else {
          const at = 64 * e;
          for (let k = 0; k < 8; k++) {
            const r = at + 8 * k,
              n = (k & 4 ? c : a) + (k & 2 ? 4 : 0) + s + (k & 1);
            to[n] +=
              cells[r] * of[a + s] +
              cells[r + 1] * of[a + s + 1] +
              cells[r + 2] * of[b + s] +
              cells[r + 3] * of[b + s + 1] +
              cells[r + 4] * of[c + s] +
              cells[r + 5] * of[c + s + 1] +
              cells[r + 6] * of[d + s] +
              cells[r + 7] * of[d + s + 1];
          }
        }
      }
    }
  };
  const mean = ({ nx: w, ny: h, cells }: Level, near: Level) => {
    cells.fill(0);
    for (let j = 0; j < 2 * h; j++) {
      for (let i = 0; i < 2 * w; i++) {
        const from = 4 * (j * near.nx + i),
          to = 4 * ((j >> 1) * w + (i >> 1));
        cells[to] += near.cells[from] / 4;
        for (let n = 1; n < 4; n++) {
          cells[to + n] += near.cells[from + n];
        }
      }
    }
  };
  const coarsen = (level: number) => {
    const { nx: w, cells } = levels[level],
      near = levels[level - 1],
      own = new Float64Array(64),
      part = new Float64Array(64);
    cells.fill(0);
    for (const e of near.live.cells) {
      const i = e % near.nx,
        j = Math.floor(e / near.nx),
        to = 64 * ((j >> 1) * w + (i >> 1));
      for (let n = 0; n < 64; n++) {
        own[n] = level === 2 ? near.cells[4 * e] * stiff[n] : near.cells[64 * e + n];
      }
      if (level === 2) {
        const at = 4 * e;
        for (let k = 0; k < 4; k++) {
          own[18 * k] += near.cells[at + 1] / 4;
          own[18 * k + 1] += near.cells[at + 2] / 4;
          own[18 * k + 8] += near.cells[at + 2] / 4;
          own[18 * k + 9] += near.cells[at + 3] / 4;
        }
      }
      const share = (k: number, big: number) => {
        const x = ((i & 1) + (k & 1)) / 2,
          y = ((j & 1) + (k >> 1)) / 2;
        return (big & 1 ? x : 1 - x) * (big & 2 ? y : 1 - y);
      };
      part.fill(0);
      for (let b = 0; b < 4; b++) {
        for (let big = 0; big < 4; big++) {
          const s = share(b, big);
          for (let r = 0; s && r < 8; r++) {
            part[8 * r + 2 * big] += s * own[8 * r + 2 * b];
            part[8 * r + 2 * big + 1] += s * own[8 * r + 2 * b + 1];
          }
        }
      }
      for (let k = 0; k < 4; k++) {
        for (let big = 0; big < 4; big++) {
          const s = share(k, big);
          for (let c = 0; s && c < 8; c++) {
            cells[to + 16 * big + c] += s * part[16 * k + c];
            cells[to + 16 * big + 8 + c] += s * part[16 * k + 8 + c];
          }
        }
      }
    }
  };
  /** After the cells have changed. */
  const setup = () => {
    levels.forEach((level, k) => {
      if (k === 1) {
        mean(level, fine);
      } else if (k) {
        coarsen(k);
      }
      const { nx: w, ny: h, cells, undo, live } = level,
        each = k < 2 ? 4 : 64,
        there: number[] = [],
        sum = new Float64Array(undo.length);
      for (let e = 0; e < w * h; e++) {
        if (!cells[each * e]) {
          continue;
        }
        there.push(e);
        for (let c = 0; c < 4; c++) {
          const n = 4 * (e + Math.floor(e / w) + (c & 1) + (c >> 1) * (w + 1)),
            d = 18 * c;
          for (const [at, from, hold] of [
            [0, 0, 1],
            [1, 1, 2],
            [2, 9, 3],
          ]) {
            sum[n + at] +=
              k < 2 ? cells[4 * e] * stiff[d + from] + cells[4 * e + hold] / 4 : cells[64 * e + d + from];
          }
        }
      }
      undo.fill(0);
      const nodes: number[] = [];
      for (let n = 0; n < sum.length; n += 4) {
        const [a, b, d] = sum.subarray(n, n + 3),
          det = a * d - b * b;
        if (a > 0 && det > 1e-9 * a * d) {
          undo.set([d / det, -b / det, a / det, 1], n);
        }
        if (a > 0) {
          nodes.push(n);
        }
      }
      live.cells = Int32Array.from(there);
      live.nodes = Int32Array.from(nodes);
    });
  };
  /** A step of smoothing; `first` starts from nothing. */
  const sweep = (k: number, keep: number, step: number, first = false) => {
    const { asked, answer, last, undo, live, pulled: back } = levels[k];
    if (!first) {
      pull(k, answer, back);
    }
    for (const n of live.nodes) {
      for (let s = n; s < n + 4; s += 2) {
        const x = first ? asked[s] : asked[s] - back[s],
          y = first ? asked[s + 1] : asked[s + 1] - back[s + 1],
          dx = keep * last[s] + step * (undo[n] * x + undo[n + 1] * y),
          dy = keep * last[s + 1] + step * (undo[n + 1] * x + undo[n + 2] * y);
        last[s] = dx;
        last[s + 1] = dy;
        answer[s] = first ? dx : answer[s] + dx;
        answer[s + 1] = first ? dy : answer[s + 1] + dy;
      }
    }
  };
  /** Sweeps after the first one, faster and faster (Chebyshev). */
  const sweeps = (k: number, times: number) => {
    let last = half / middle;
    for (let s = 1; s < times; s++) {
      const next = 1 / ((2 * middle) / half - last);
      sweep(k, next * last, (2 * next) / half);
      last = next;
    }
  };
  const cycle = (k: number) => {
    sweep(k, 0, 1 / middle, true);
    if (k === levels.length - 1) {
      sweeps(k, 24);
      return;
    }
    sweeps(k, 2);
    const own = levels[k],
      next = levels[k + 1],
      wide = own.nx + 1,
      coarse = next.nx + 1;
    pull(k, own.answer, own.pulled);
    next.asked.fill(0);
    const each = (visit: (n: number, big: number) => void) => {
      for (const n of own.live.nodes) {
        const i = (n >> 2) % wide,
          j = Math.floor((n >> 2) / wide);
        for (let q = 0; q < 4; q++) {
          visit(n, 4 * (((j + (q >> 1)) >> 1) * coarse + ((i + (q & 1)) >> 1)));
        }
      }
    };
    each((n, big) => {
      for (let s = 0; s < 4; s++) {
        next.asked[big + s] += (own.asked[n + s] - own.pulled[n + s]) / 4;
      }
    });
    cycle(k + 1);
    each((n, big) => {
      for (let s = 0; s < 4; s++) {
        own.answer[n + s] += next.answer[big + s] / 4;
      }
    });
    sweep(k, 0, 1 / middle);
    sweeps(k, 2);
  };
  const dot = (a: Float32Array, b: Float32Array) => {
    const sum = [0, 0];
    for (const n of fine.live.nodes) {
      sum[0] += a[n] * b[n] + a[n + 1] * b[n + 1];
      sum[1] += a[n + 2] * b[n + 2] + a[n + 3] * b[n + 3];
    }
    return sum;
  };
  return {
    nx,
    ny,
    cells: fine.cells,
    shift,
    load,
    setup,
    /** After the loads or the cells have changed. */
    resume() {
      way.fill(0);
      pull(0, shift, pulled);
      for (const n of fine.live.nodes) {
        for (let s = 0; s < 4; s++) {
          fine.asked[n + s] = load[n + s] - pulled[n + s];
        }
      }
      gain.fill(0);
    },
    round() {
      cycle(0);
      const now = dot(fine.asked, fine.answer),
        turn = now.map((g, c) => (gain[c] > 0 ? g / gain[c] : 0));
      for (const n of fine.live.nodes) {
        for (let s = 0; s < 4; s++) {
          way[n + s] = fine.answer[n + s] + turn[s >> 1] * way[n + s];
        }
      }
      pull(0, way, pulled);
      const asked = dot(way, pulled),
        step = now.map((g, c) => (asked[c] > 1e-30 ? g / asked[c] : 0));
      for (const n of fine.live.nodes) {
        for (let s = 0; s < 4; s++) {
          shift[n + s] += step[s >> 1] * way[n + s];
          fine.asked[n + s] -= step[s >> 1] * pulled[n + s];
        }
      }
      gain[0] = now[0];
      gain[1] = now[1];
    },
  };
}
export type PlasticRest = ReturnType<typeof plasticRest>;
