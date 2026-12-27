/** Leaves that a storm tears off, and motes that show how the air goes: both are only drawn. */
import { chances, windAt, type Tree, type WindField } from './tree';

/** Leaves drawn at each node that bears some. */
export const leavesEach = 40;
export const mostLeaves = 1400;
export const motes = 1100;
/** Seconds a mote is seen, and a leaf at most. */
export const moteSeconds = 1.5;
const leafSeconds = 14;
/** Metres a second at which a leaf sinks in still air. */
const sinks = 1.1;

/** Four numbers each: where it is, how old it is in seconds and what tells it from others; then its speed. */
export type Drift = Readonly<{ at: Float32Array; speed: Float32Array }>;
const drift = (count: number): Drift => ({
  at: new Float32Array(4 * count).fill(1e3),
  speed: new Float32Array(2 * count),
});

export function createDrift() {
  const leaves = drift(mostLeaves),
    air = drift(motes),
    chance = chances(17);
  let next = 0,
    before = new Float32Array(0);
  for (let k = 0; k < motes; k++) {
    air.at[4 * k + 2] = moteSeconds * chance();
  }
  return {
    leaves,
    air,
    /** Leaves of a new tree. */
    begin(tree: Tree) {
      leaves.at.fill(1e3);
      before = Float32Array.from(tree.leaf);
    },
    step(tree: Tree, field: WindField, seconds: number) {
      // One goes for each that is no longer drawn on the tree.
      for (let i = 0; i < tree.wood; i++) {
        const grown = tree.grown[i];
        if (grown > 0 && tree.leaf[i] < before[i]) {
          const left = (leaf: number) => Math.floor((leavesEach * leaf) / grown + 0.5);
          for (let k = left(before[i]) - left(tree.leaf[i]); k > 0; k--) {
            leaves.at.set(
              [tree.x[i] + 0.8 * (chance() - 0.5), tree.y[i] + 0.8 * (chance() - 0.5), 0, chance()],
              4 * next,
            );
            leaves.speed.set([tree.vx[i], tree.vy[i]], 2 * next);
            next = (next + 1) % mostLeaves;
          }
          before[i] = tree.leaf[i];
        }
      }
      const { at, speed } = leaves,
        follows = 1 - Math.exp(-seconds / 0.18);
      for (let k = 0; k < mostLeaves; k++) {
        const a = 4 * k,
          own = at[a + 3];
        if (at[a + 2] > leafSeconds) {
          continue;
        }
        at[a + 2] += seconds;
        const wind = windAt(field, at[a], at[a + 1]),
          lies = at[a + 1] < 0.08,
          strong = Math.abs(wind[0]),
          // It tumbles, each at its own pace.
          sways = Math.sin(at[a + 2] * (3 + 5 * own) + 40 * own);
        speed[2 * k] += follows * (wind[0] * (lies ? 0.25 : 0.95) - speed[2 * k]);
        speed[2 * k + 1] += follows * (wind[1] + (0.12 * strong + 0.5) * sways - sinks - speed[2 * k + 1]);
        at[a] += seconds * (lies && strong < 6 ? 0 : speed[2 * k]);
        at[a + 1] = Math.max(0.05, at[a + 1] + seconds * speed[2 * k + 1]);
      }
      for (let k = 0; k < motes; k++) {
        const a = 4 * k;
        air.at[a + 2] += seconds;
        if (air.at[a + 2] > moteSeconds) {
          air.at.set(
            [
              field.left + chance() * field.across * field.cell,
              0.2 + chance() * (field.up * field.cell - 1),
              air.at[a + 2] % moteSeconds,
              chance(),
            ],
            a,
          );
        }
        const wind = windAt(field, air.at[a], air.at[a + 1]);
        air.speed[2 * k] = wind[0];
        air.speed[2 * k + 1] = wind[1];
        air.at[a] += seconds * wind[0];
        air.at[a + 1] += seconds * wind[1];
      }
    },
  };
}
