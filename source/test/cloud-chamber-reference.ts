import { normal, type Random, type Vector } from '../model/cloud-chamber-particles';
import {
  alcohol,
  chamberLevels,
  coldAir,
  drift,
  gravity,
  ions,
  mostRise,
  seedRadius,
  spreadIons,
  swirl,
  toLine,
} from '../model/cloud-chamber-vapour';

type ChamberSettings = Readonly<{
  size: Vector;
  cells: Vector;
  floor: number;
  lid: number;
  capacity: number;
}>;

/** What the graphics chip does in fields/cloud-chamber.wgsl, once more on the processor and step by step the same, for
 * the tests of the physics. */
export function createChamber(settings: ChamberSettings, random: Random) {
  const { size, cells, floor, lid, capacity } = settings,
    [nx, ny, nz] = cells,
    dx = size[0] / nx,
    dz = size[2] / nz,
    volume = dx * (size[1] / ny) * dz,
    count = nx * ny * nz,
    layer = nx * ny;
  const levels = chamberLevels(nz, size[2], floor, lid),
    { celsius, full, fullRise, onIons, inAir, rest, lidVapour, floorVapour } = levels;
  const vapour = new Float32Array(count),
    warmth = new Float32Array(count),
    rise = new Float32Array(count),
    next = [new Float32Array(count), new Float32Array(count), new Float32Array(count)],
    uptake = new Float32Array(count),
    load = new Float32Array(count),
    thin = new Float32Array(count),
    // Saturation before the step's own warmth: what the droplets were fed at.
    held = new Float32Array(count),
    lineFlow = toLine(dx, size[1] / ny, dz);
  for (let i = 0; i < count; i++) {
    vapour[i] = rest[Math.floor(i / layer)];
  }
  // A droplet: place, radius (0 while it is a bare ion, −1 when the slot is free) and how many it stands for.
  const drops = new Float32Array(5 * capacity).fill(-1),
    reach = new Float32Array(capacity),
    cellOf = new Int32Array(capacity);
  let newest = 0,
    time = 0,
    mist = 0;

  const add = (x: number, y: number, z: number, pairs: number) => {
    if (x > 0 && x < size[0] && y > 0 && y < size[1] && z > 0 && z < size[2]) {
      drops.set([x, y, z, 0, pairs], 5 * newest);
      newest = (newest + 1) % capacity;
    }
  };
  const ion = spreadIons(levels, random, add);
  const nearest = (value: number, step: number, n: number) =>
    Math.max(0, Math.min(n - 1, Math.floor(value / step + random() - 0.5)));
  const saturated = (i: number, k: number) => full[k] * Math.exp(fullRise[k] * warmth[i]);

  function step(dt: number) {
    const stir = Math.sqrt(2 * swirl * dt),
      wander = Math.sqrt(2 * ions.diffusion * dt);
    uptake.fill(0);
    load.fill(0);
    for (let n = 0; n < capacity; n++) {
      const d = 5 * n,
        r = drops[d + 3];
      if (r < 0) {
        continue;
      }
      // A random one of the cells around, by nearness: smooth over time, and it takes from where it is fed.
      const k = nearest(drops[d + 2], dz, nz),
        i = k * layer + nearest(drops[d + 1], size[1] / ny, ny) * nx + nearest(drops[d], dx, nx),
        over = vapour[i] - saturated(i, k);
      cellOf[n] = i;
      if (r === 0) {
        if (vapour[i] > onIons[k] * saturated(i, k)) {
          drops[d + 3] = seedRadius;
        } else if (random() < dt / ions.life) {
          drops[d + 3] = -1;
        } else {
          for (const axis of [0, 1, 2]) {
            drops[d + axis] += wander * normal(random);
          }
        }
        reach[n] = 0;
        continue;
      }
      // The radius halfway through the step: r² grows evenly.
      reach[n] = Math.sqrt(Math.max(0, r * r + (alcohol.diffusion * dt * over) / alcohol.density));
      uptake[i] += (drops[d + 4] * 4 * Math.PI * reach[n] * alcohol.diffusion) / volume;
      load[i] += (drops[d + 4] * (4 / 3) * Math.PI * r ** 3 * alcohol.density) / volume;
    }

    // What the droplets take, never below saturation, and the warmth it sets free.
    for (let i = 0; i < count; i++) {
      const k = Math.floor(i / layer),
        had = vapour[i],
        most = saturated(i, k);
      held[i] = most;
      if (uptake[i] > 0) {
        thin[i] = 1 / (1 + uptake[i] / lineFlow);
        uptake[i] *= thin[i];
        vapour[i] = (had + uptake[i] * dt * most) / (1 + uptake[i] * dt);
      }
      const above = vapour[i] - inAir[k] * most;
      if (above > 0) {
        vapour[i] -= above;
        mist += above * volume;
      }
      warmth[i] += ((had - vapour[i]) * alcohol.heat) / (coldAir.density * coldAir.heatCapacity);
    }
    for (let n = 0; n < capacity; n++) {
      const d = 5 * n,
        r = drops[d + 3];
      if (r <= 0) {
        continue;
      }
      const i = cellOf[n],
        cube =
          r ** 3 +
          (3 * thin[i] * reach[n] * alcohol.diffusion * dt * (vapour[i] - held[i])) / alcohol.density;
      // It sinks as Stokes says, in air that moves.
      drops[d + 2] += dt * (rise[i] - (2 * alcohol.density * gravity * r * r) / (9 * coldAir.viscosity));
      const [vx, vy] = drift(drops[d], drops[d + 1], drops[d + 2], time);
      drops[d] += vx * dt + stir * normal(random);
      drops[d + 1] += vy * dt + stir * normal(random);
      drops[d + 3] = cube > seedRadius ** 3 / 8 && drops[d + 2] > 0 ? Math.cbrt(cube) : -1;
    }
    spread(dt);
    time += dt;
  }
  /** Vapour, warmth and the air's rise even out; what rises or sinks takes warmth and vapour along. */
  function spread(dt: number) {
    const viscous = coldAir.viscosity / coldAir.density,
      slope = (lid - floor) / size[2],
      wx = dt / (dx * dx),
      wy = dt / (size[1] / ny) ** 2,
      wz = dt / (dz * dz);
    for (let k = 0, i = 0; k < nz; k++) {
      const kelvin = celsius[k] + 273.15;
      let up = 0;
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++, i++) {
          const w = x > 0 ? i - 1 : i,
            e = x < nx - 1 ? i + 1 : i,
            s = y > 0 ? i - nx : i,
            n = y < ny - 1 ? i + nx : i,
            c = vapour[i],
            t = warmth[i],
            u = rise[i],
            // Taken from the side it comes from: stays between the values around while it moves less than a cell.
            moved = (u * dt) / dz,
            below = k > 0 ? vapour[i - layer] : 2 * floorVapour - c,
            above = k < nz - 1 ? vapour[i + layer] : 2 * lidVapour - c,
            tBelow = k > 0 ? warmth[i - layer] : -t,
            tAbove = k < nz - 1 ? warmth[i + layer] : -t,
            uBelow = k > 0 ? rise[i - layer] : -u,
            uAbove = k < nz - 1 ? rise[i + layer] : -u;
          next[0][i] =
            c +
            alcohol.diffusion *
              (wx * (vapour[w] + vapour[e] - 2 * c) +
                wy * (vapour[s] + vapour[n] - 2 * c) +
                wz * (below + above - 2 * c)) -
            Math.abs(moved) * (c - (u > 0 ? below : above));
          next[1][i] =
            t +
            coldAir.heatDiffusion *
              (wx * (warmth[w] + warmth[e] - 2 * t) +
                wy * (warmth[s] + warmth[n] - 2 * t) +
                wz * (tBelow + tAbove - 2 * t)) -
            Math.abs(moved) * (t - (u > 0 ? tBelow : tAbove)) -
            u * dt * slope;
          // Half the weight: in air that cannot be squeezed the pressure takes the other half off a long level trail.
          next[2][i] =
            u +
            viscous *
              (wx * (rise[w] + rise[e] - 2 * u) +
                wy * (rise[s] + rise[n] - 2 * u) +
                wz * (uBelow + uAbove - 2 * u)) +
            0.5 * gravity * dt * (next[1][i] / kelvin + (0.52 * (rest[k] - c) - load[i]) / coldAir.density);
          up += next[2][i] / layer;
        }
      }
      // As much as rises on a level comes down on it.
      for (let j = i - layer; j < i; j++) {
        next[2][j] = Math.max(-mostRise, Math.min(mostRise, next[2][j] - up));
      }
    }
    vapour.set(next[0]);
    warmth.set(next[1]);
    rise.set(next[2]);
  }

  return {
    ion,
    step,
    drops,
    vapour,
    warmth,
    rise,
    levels,
    get mist() {
      return mist;
    },
    /** Alcohol in the droplets, g. */
    liquid() {
      let sum = 0;
      for (let d = 0; d < drops.length; d += 5) {
        sum += drops[d + 3] > 0 ? drops[d + 4] * (4 / 3) * Math.PI * drops[d + 3] ** 3 * alcohol.density : 0;
      }
      return sum;
    },
  };
}
