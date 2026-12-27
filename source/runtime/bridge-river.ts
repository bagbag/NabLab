import { bridgeGravity, bridgeSite, groundAt } from '../model/bridge';
import type { BridgeFrame, Truck } from './bridge-solver';

/** The river's surface in columns between its banks: a wave that spreads both ways from what falls in. */
export const riverColumns = 160;
export const riverReach = [3, 29.5] as const;
export const mostDrops = 1600;
/** Per drop: place, speed, size, share of its life left, how much it is mist, and nothing. */
export const dropFloats = 8;
const wide = (riverReach[1] - riverReach[0]) / riverColumns,
  /** Metres a second. */
  waveSpeed = 4,
  calm = 0.9;

/** Waves and spray where bridge and truck strike the water. They push on nothing: only the picture has them. */
export function createRiver() {
  const height = new Float32Array(riverColumns),
    pace = new Float32Array(riverColumns),
    drops = new Float32Array(dropFloats * mostDrops),
    lives = new Float32Array(mostDrops);
  let count = 0,
    seen: Readonly<{ frame: BridgeFrame; y: Float64Array; wheels: readonly number[] }> | undefined;
  const splash = (frame: BridgeFrame, x: number, vx: number, vy: number, mass: number) => {
    const hard = -vy;
    if (hard < 1 || x < riverReach[0] || x > riverReach[1]) {
      return;
    }
    frame.heard.push({ kind: 'splash', step: frame.steps, x, energy: 0.5 * mass * hard ** 2, length: 0 });
    const middle = (x - riverReach[0]) / wide,
      depth = Math.min(1, mass / 500);
    for (let k = Math.max(0, Math.floor(middle) - 6); k < Math.min(riverColumns, middle + 7); k++) {
      // Pressed down in the middle and up beside it.
      const off = (k - middle) / 2.5;
      pace[k] -= 0.9 * hard * depth * (1 - off * off) * Math.exp((-off * off) / 2);
    }
    const more = Math.min(mostDrops - count, Math.round(Math.min(130, (hard * mass) / 45)));
    for (let k = 0; k < more; k++) {
      const mist = k % 6 === 0,
        side = 2 * Math.random() - 1,
        // The crown's edge flies highest.
        up = hard * (0.25 + 0.75 * Math.random() ** 1.5) * (mist ? 0.45 : 0.9);
      lives[count] = mist ? 1.4 : 3;
      drops.set(
        [
          x + 0.4 * side,
          bridgeSite.water + 0.05,
          (0.25 * vx + side * hard * 0.45) * (mist ? 0.3 : 1),
          up,
          mist ? 0.5 + 0.6 * Math.random() : 0.035 + 0.075 * Math.random() ** 2,
          1,
          Number(mist),
          0,
        ],
        dropFloats * count++,
      );
    }
  };
  return {
    height,
    drops,
    get count() {
      return count;
    },
    /** Moves water and spray on, and lets in what has reached the surface since the last call. */
    advance(frame: BridgeFrame, truck: Truck, seconds: number) {
      const { water } = bridgeSite;
      if (seen?.frame === frame) {
        for (let i = 0; i < frame.nodes; i++) {
          if (seen.y[i] > water && frame.y[i] <= water) {
            splash(frame, frame.x[i], frame.vx[i], frame.vy[i], frame.mass[i]);
          }
          seen.y[i] = frame.y[i];
        }
        const { wheels } = seen;
        truck.wheels.forEach((wheel, k) => {
          if (wheels[k] > water && wheel.y <= water) {
            splash(frame, wheel.x, wheel.vx, wheel.vy, truck.mass / 3);
          }
        });
        seen = { ...seen, wheels: truck.wheels.map(({ y }) => y) };
      } else {
        // Another bridge: the spray of the last one is gone.
        count = 0;
        seen = { frame, y: Float64Array.from(frame.y), wheels: truck.wheels.map(({ y }) => y) };
      }
      const parts = Math.ceil(seconds / 0.02),
        dt = seconds / Math.max(1, parts);
      for (let part = 0; part < parts; part++) {
        for (let k = 0; k < riverColumns; k++) {
          const left = height[Math.max(0, k - 1)],
            right = height[Math.min(riverColumns - 1, k + 1)];
          pace[k] += dt * ((waveSpeed / wide) ** 2 * (left + right - 2 * height[k]) - calm * pace[k]);
        }
        for (let k = 0; k < riverColumns; k++) {
          height[k] = Math.max(-0.9, Math.min(1.1, height[k] * (1 - 0.6 * dt) + dt * pace[k]));
        }
      }
      let kept = 0;
      for (let k = 0; k < count; k++) {
        const at = dropFloats * k,
          mist = drops[at + 6] > 0.5,
          drag = Math.exp(-seconds * (mist ? 2.2 : 0.25));
        drops[at + 2] *= drag;
        drops[at + 3] = drops[at + 3] * drag - seconds * bridgeGravity * (mist ? 0.12 : 1);
        drops[at] += seconds * drops[at + 2];
        drops[at + 1] += seconds * drops[at + 3];
        drops[at + 5] -= seconds / lives[k];
        if (drops[at + 5] > 0 && drops[at + 1] > Math.max(water - 0.1, groundAt(drops[at]))) {
          drops.copyWithin(dropFloats * kept, at, at + dropFloats);
          lives[kept++] = lives[k];
        }
      }
      count = kept;
    },
  };
}
export type River = ReturnType<typeof createRiver>;
