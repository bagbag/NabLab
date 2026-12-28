/**
 * Gas in an engine cut open: chambers whose walls move, and the passages between them. The Euler equations of an ideal
 * gas on square cells, with the scheme of fields/grid-gas-dynamics.wgsl (MUSCL-Hancock with the HLLC flux; Toro, Riemann
 * Solvers and Numerical Methods for Fluid Dynamics, 3rd ed., 2009). What is new is moving metal: a wall that moves along
 * x bounds a column of cells as wide as the room it leaves them, from one cell to two. A wider one splits, a narrower
 * one joins its neighbour. The wall takes the pressure of the wave it makes, so what the gas loses in energy is what the
 * wall gains in work, to the last digit, and no gram is lost. Lengths are in cells, x to the right and y upwards.
 */

/** Rows of gas between two walls that may move: `left` and `right` are where they stand, `roofed` if nothing opens above. A room with a rod in it has only the `share` 0 to 1 of its depth for the gas. */
export type GasRoom = {
  from: number;
  to: number;
  left: number;
  right: number;
  roofed?: boolean;
  share?: number;
};
/** A hole out of the plane into a pipe with gas of this density and pressure; `area` in cell faces, for each of its cells. */
export type GasMouth = { cells: readonly number[]; area: number; density: number; pressure: number };
export type EngineGasSetup = Readonly<{
  columns: number;
  rows: number;
  gamma: number;
  /** Whether gas is in a cell outside all rooms. */
  passage: (x: number, y: number) => boolean;
  rooms: readonly GasRoom[];
  mouths: readonly GasMouth[];
  density: number;
  pressure: number;
}>;
export type EngineGas = ReturnType<typeof createEngineGas>;

/** Mass through a hole a unit of area and time, from gas at rest: an ideal nozzle, choked where the pressure falls enough. */
export function nozzle(density: number, pressure: number, beyond: number, gamma: number) {
  const least = (2 / (gamma + 1)) ** (gamma / (gamma - 1)),
    ratio = Math.max(least, Math.min(1, beyond / pressure));
  return (
    ratio ** (1 / gamma) *
    Math.sqrt(((2 * gamma) / (gamma - 1)) * pressure * density * (1 - ratio ** ((gamma - 1) / gamma)))
  );
}

/** The pressure on a wall that the gas runs against at this speed, or away from: a shock or a fan. */
export function wallPressure(density: number, pressure: number, against: number, gamma: number) {
  if (against <= 0) {
    const sound = Math.sqrt((gamma * pressure) / density);
    return pressure * Math.max(0, 1 + ((gamma - 1) / 2) * (against / sound)) ** ((2 * gamma) / (gamma - 1));
  }
  const a = 2 / ((gamma + 1) * density),
    b = ((gamma - 1) / (gamma + 1)) * pressure,
    s = (against * against) / a;
  return pressure + 0.5 * (s + Math.sqrt(s * s + 4 * s * (pressure + b)));
}

export function createEngineGas(setup: EngineGasSetup) {
  const { columns, rows, gamma, rooms, mouths } = setup,
    count = columns * rows,
    /** What each cell holds: mass, momentum along x and y, energy. */
    held = new Float32Array(4 * count),
    width = new Float32Array(count),
    /** 0 metal, 1 a passage, then a number for each room. */
    region = new Uint8Array(count),
    /** Density, both speeds and pressure. */
    state = new Float32Array(4 * count),
    /** At each cell's left, right, lower and upper face, half a step on. */
    faces = new Float32Array(16 * count),
    change = new Float32Array(4 * count),
    flux = new Float32Array(4),
    pushes = rooms.map(() => ({ left: 0, right: 0 })),
    flows = mouths.map(() => ({ mass: 0, energy: 0 }));
  // A piston at the end of its stroke leaves one whole column, which rounding must not take away.
  const ends = rooms.map(({ left, right }) => ({
    first: Math.ceil(left - 1e-9),
    last: Math.floor(right + 1e-9) - 1,
  }));

  const put = (c: number, density: number, pressure: number) => {
    held[4 * c] = density * width[c];
    held[4 * c + 1] = held[4 * c + 2] = 0;
    held[4 * c + 3] = (pressure / (gamma - 1)) * width[c];
  };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const c = y * columns + x,
        room = rooms.findIndex(
          ({ from, to }, k) => y >= from && y < to && x >= ends[k].first && x <= ends[k].last,
        );
      region[c] = room >= 0 ? room + 2 : +setup.passage(x, y);
      width[c] = 1;
      if (room >= 0) {
        width[c] = widthIn(room, x);
      }
      if (region[c]) {
        put(c, setup.density, setup.pressure);
      }
    }
  }
  function widthIn(room: number, x: number) {
    const { first, last } = ends[room];
    return (x === last ? rooms[room].right : x + 1) - (x === first ? rooms[room].left : x);
  }

  /** What every cell's gas is like, and how long the next step may be at most. */
  function pace() {
    let fastest = 1e-30;
    for (let c = 0; c < count; c++) {
      if (!region[c]) {
        continue;
      }
      const i = 4 * c,
        mass = held[i],
        u = held[i + 1] / mass,
        v = held[i + 2] / mass,
        p = ((gamma - 1) * (held[i + 3] - 0.5 * mass * (u * u + v * v))) / width[c],
        density = mass / width[c];
      state[i] = density;
      state[i + 1] = u;
      state[i + 2] = v;
      state[i + 3] = p;
      const sound = Math.sqrt((gamma * p) / density);
      fastest = Math.max(fastest, Math.abs(u) + sound + Math.abs(v) + sound);
    }
    return 0.9 / fastest;
  }

  /** The flux between two face states along x (`along` 1) or y (2), into `flux`: HLLC. */
  function between(l: number, r: number, along: 1 | 2) {
    const across = 3 - along,
      dl = faces[l],
      ul = faces[l + along],
      pl = faces[l + 3],
      dr = faces[r],
      ur = faces[r + along],
      pr = faces[r + 3],
      cl = Math.sqrt((gamma * pl) / dl),
      cr = Math.sqrt((gamma * pr) / dr),
      star = Math.max(0, 0.5 * (pl + pr) - 0.125 * (ur - ul) * (dl + dr) * (cl + cr)),
      g = (gamma + 1) / (2 * gamma),
      sl = ul - cl * (star > pl ? Math.sqrt(1 + g * (star / pl - 1)) : 1),
      sr = ur + cr * (star > pr ? Math.sqrt(1 + g * (star / pr - 1)) : 1),
      middle = (pr - pl + dl * ul * (sl - ul) - dr * ur * (sr - ur)) / (dl * (sl - ul) - dr * (sr - ur)),
      fromLeft = middle >= 0,
      k = fromLeft ? l : r,
      d = faces[k],
      u = faces[k + along],
      w = faces[k + across],
      p = faces[k + 3],
      s = fromLeft ? sl : sr,
      e = p / (gamma - 1) + 0.5 * d * (u * u + w * w);
    let mass = d * u,
      push = mass * u + p,
      energy = (e + p) * u;
    if (fromLeft ? sl < 0 : sr > 0) {
      const dense = (d * (s - u)) / (s - middle);
      mass += s * (dense - d);
      push += s * (dense * middle - d * u);
      energy += s * (dense * (e / d + (middle - u) * (middle + p / (d * (s - u)))) - e);
    }
    flux[0] = mass;
    flux[along] = push;
    flux[across] = mass * w;
    flux[3] = energy;
  }
  /** Minmod: the gentler slope to both sides, none at a peak. */
  const slope = (a: number, b: number) => (a * b > 0 ? (Math.abs(a) < Math.abs(b) ? a : b) : 0);
  const open = (c: number, d: number) => region[c] > 0 && region[c] === region[d];
  /** Passages open into a room's fixed end, beside its first or last cell. */
  const beside = (c: number, d: number) => region[c] > 0 && region[d] > 0;

  /**
   * One step of this length, in which the rooms' walls go to `to`. Afterwards `pushes` holds the force on every room's
   * walls away from its gas, in pressure times cell faces of full depth, and `flows` what came in through every mouth in the step.
   */
  function step(seconds: number, to: readonly Readonly<{ left: number; right: number }>[]) {
    const speeds = rooms.map((room, k) => ({
      left: (to[k].left - room.left) / seconds,
      right: (to[k].right - room.right) / seconds,
    }));
    change.fill(0);
    for (const push of pushes) {
      push.left = push.right = 0;
    }
    // Each cell's faces half a step on.
    for (let c = 0; c < count; c++) {
      if (!region[c]) {
        continue;
      }
      const i = 4 * c,
        f = 16 * c,
        room = region[c] - 2,
        x = c % columns,
        west = x > 0 && beside(c, c - 1),
        east = x < columns - 1 && beside(c, c + 1),
        south = c >= columns && open(c, c - columns),
        north = c < count - columns && open(c, c + columns),
        wl = room >= 0 && !west ? speeds[room].left : 0,
        wr = room >= 0 && !east ? speeds[room].right : 0,
        d = state[i],
        u = state[i + 1],
        v = state[i + 2],
        p = state[i + 3],
        dx = west && east ? slope(d - state[i - 4], state[i + 4] - d) : 0,
        px = west && east ? slope(p - state[i - 1], state[i + 7] - p) : 0,
        ux = slope(west ? u - state[i - 3] : 2 * (u - wl), east ? state[i + 5] - u : 2 * (wr - u)),
        vx = west && east ? slope(v - state[i - 2], state[i + 6] - v) : 0,
        s = i - 4 * columns,
        n = i + 4 * columns,
        dy = south && north ? slope(d - state[s], state[n] - d) : 0,
        py = south && north ? slope(p - state[s + 3], state[n + 3] - p) : 0,
        uy = south && north ? slope(u - state[s + 1], state[n + 1] - u) : 0,
        vy = slope(south ? v - state[s + 2] : 2 * v, north ? state[n + 2] - v : -2 * v),
        half = 0.5 * seconds,
        spread = ux / width[c] + vy,
        d2 = d - half * ((u * dx) / width[c] + v * dy + d * spread),
        u2 = u - half * ((u * ux + px / d) / width[c] + v * uy),
        v2 = v - half * ((u * vx) / width[c] + v * vy + py / d),
        p2 = p - half * ((u * px) / width[c] + v * py + gamma * p * spread),
        fine = d2 > Math.abs(dx) + Math.abs(dy) && p2 > Math.abs(px) + Math.abs(py) ? 0.5 : 0;
      for (let k = 0; k < 4; k++) {
        const side = (k % 2 ? 1 : -1) * fine,
          lies = k < 2;
        faces[f + 4 * k] = (fine ? d2 : d) + side * (lies ? dx : dy);
        faces[f + 4 * k + 1] = (fine ? u2 : u) + side * (lies ? ux : uy);
        faces[f + 4 * k + 2] = (fine ? v2 : v) + side * (lies ? vx : vy);
        faces[f + 4 * k + 3] = (fine ? p2 : p) + side * (lies ? px : py);
      }
    }
    // A room with a rod in it counts what a cell of full depth would hold, so what crosses its edge weighs more in it.
    const share = (c: number) => (region[c] > 1 && rooms[region[c] - 2].share) || 1,
      pass = (c: number, d: number, along: 1 | 2, area: number) => {
        between(16 * c + (along === 1 ? 4 : 12), 16 * d + (along === 1 ? 0 : 8), along);
        const lower = area / (region[c] === region[d] ? 1 : share(c)),
          upper = area / (region[c] === region[d] ? 1 : share(d));
        for (let k = 0; k < 4; k++) {
          change[4 * c + k] -= lower * flux[k];
          change[4 * d + k] += upper * flux[k];
        }
      },
      wallAt = (c: number, side: number, speed: number) => {
        const f = 16 * c + 4 * side,
          out = side % 2 ? 1 : -1;
        return wallPressure(faces[f], faces[f + 3], out * (faces[f + (side < 2 ? 1 : 2)] - speed), gamma);
      };
    for (let c = 0; c < count; c++) {
      if (!region[c]) {
        continue;
      }
      const x = c % columns,
        room = region[c] - 2;
      if (x < columns - 1 && beside(c, c + 1)) {
        pass(c, c + 1, 1, 1);
      } else {
        const speed = room >= 0 ? speeds[room].right : 0,
          p = wallAt(c, 1, speed);
        change[4 * c + 1] -= p;
        change[4 * c + 3] -= p * speed;
        if (room >= 0) {
          pushes[room].right += p * share(c);
        }
      }
      if (x === 0 || !beside(c, c - 1)) {
        const speed = room >= 0 ? speeds[room].left : 0,
          p = wallAt(c, 0, speed);
        change[4 * c + 1] += p;
        change[4 * c + 3] += p * speed;
        if (room >= 0) {
          pushes[room].left += p * share(c);
        }
      }
      if (c < count - columns && open(c, c + columns)) {
        pass(c, c + columns, 2, width[c]);
      } else {
        change[4 * c + 2] -= wallAt(c, 3, 0) * width[c];
      }
      if (c < columns || !open(c, c - columns)) {
        change[4 * c + 2] += wallAt(c, 2, 0) * width[c];
      }
    }
    // Where a room's wall slides over a port, the part of each face that is open lets gas through and is no wall.
    const link = (low: number, high: number, area: number) => {
      pass(low, high, 2, area);
      change[4 * low + 2] += wallAt(low, 3, 0) * area;
      change[4 * high + 2] -= wallAt(high, 2, 0) * area;
    };
    rooms.forEach(({ from, to: top, left, right, roofed }, k) => {
      const { first, last } = ends[k];
      for (let x = Math.max(0, Math.floor(left)); x < Math.min(columns, right); x++) {
        const area = Math.min(right, x + 1) - Math.max(left, x),
          own = Math.max(first, Math.min(last, x));
        if (area <= 0) {
          continue;
        }
        if (from > 0 && region[(from - 1) * columns + x] === 1) {
          link((from - 1) * columns + x, from * columns + own, area);
        }
        if (!roofed && top < rows && region[top * columns + x] === 1) {
          link((top - 1) * columns + own, top * columns + x, area);
        }
      }
    });
    mouths.forEach(({ cells, area, density, pressure }, k) => {
      flows[k].mass = flows[k].energy = 0;
      if (area <= 0) {
        return;
      }
      for (const c of cells) {
        const i = 4 * c,
          inward = pressure > state[i + 3],
          d = inward ? density : state[i],
          p = inward ? pressure : state[i + 3],
          gap = pressure - state[i + 3],
          // No more than halves the difference in a step.
          most = (0.5 * Math.abs(gap) * width[c] * d) / (gamma * p * seconds),
          mass = Math.sign(gap) * Math.min(most, area * nozzle(d, p, p - Math.abs(gap), gamma)),
          u = inward ? 0 : state[i + 1],
          v = inward ? 0 : state[i + 2],
          energy = mass * (((gamma / (gamma - 1)) * p) / d + 0.5 * (u * u + v * v));
        change[i] += mass;
        change[i + 1] += mass * u;
        change[i + 2] += mass * v;
        change[i + 3] += energy;
        flows[k].mass += mass * seconds;
        flows[k].energy += energy * seconds;
      }
    });
    for (let i = 0; i < 4 * count; i++) {
      held[i] += seconds * change[i];
    }
    rooms.forEach((room, k) => {
      room.left = to[k].left;
      room.right = to[k].right;
      settle(k);
    });
  }

  /** Splits a room's last column where its wall has left it too much room, or joins it to the next: both keep all they hold. */
  function settle(k: number) {
    const { from, to, left, right } = rooms[k],
      end = ends[k],
      { first, last } = end;
    if (right - last >= 2) {
      share(last, last + 1, 1 / (right - last));
      end.last++;
    } else if (right - last < 1 && last > first) {
      join(last, last - 1);
      end.last--;
    }
    if (first + 1 - left >= 2) {
      share(first, first - 1, 1 / (first + 1 - left));
      end.first--;
    } else if (first + 1 - left < 1 && end.last > first) {
      join(first, first + 1);
      end.first++;
    }
    for (let y = from; y < to; y++) {
      width[y * columns + end.first] = widthIn(k, end.first);
      width[y * columns + end.last] = widthIn(k, end.last);
    }
    function share(x: number, next: number, keeps: number) {
      for (let y = from; y < to; y++) {
        const c = y * columns + x,
          d = y * columns + next;
        region[d] = k + 2;
        width[c] = 1;
        for (let n = 0; n < 4; n++) {
          held[4 * d + n] = held[4 * c + n] * (1 - keeps);
          held[4 * c + n] *= keeps;
        }
      }
    }
    function join(x: number, next: number) {
      for (let y = from; y < to; y++) {
        const c = y * columns + x,
          d = y * columns + next;
        region[c] = 0;
        for (let n = 0; n < 4; n++) {
          held[4 * d + n] += held[4 * c + n];
          held[4 * c + n] = 0;
        }
      }
    }
  }

  /** Mass, energy and volume of a room, or of all the gas. */
  function total(room?: number) {
    let mass = 0,
      energy = 0,
      volume = 0;
    for (let c = 0; c < count; c++) {
      if (room === undefined ? region[c] : region[c] === room + 2) {
        const share = (region[c] > 1 && rooms[region[c] - 2].share) || 1;
        mass += share * held[4 * c];
        energy += share * held[4 * c + 3];
        volume += share * width[c];
      }
    }
    return { mass, energy, volume };
  }
  pace();
  return { columns, rows, rooms, ends, mouths, held, state, width, region, pushes, flows, pace, step, total };
}
