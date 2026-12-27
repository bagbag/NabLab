/** What a magnet of spins is under, in units of the bond between neighbours, and how much more of it points up than down. */
export type MagnetPoint = Readonly<{ temperature: number; push: number; pull: number }>;
export type MagnetReading = MagnetPoint & Readonly<{ trail: readonly MagnetPoint[] }>;

/** A trail this long holds a dozen loops. */
const longest = 1500;

/** Follows the pull of a whole magnet, the mean of its spins, through the temperatures and pushes it has been under. */
export function createMagnetGauge() {
  let trail: readonly MagnetPoint[] = [];
  return (spins: Float32Array, temperature: number, push: number): MagnetReading => {
    const now = { temperature, push, pull: spins.reduce((sum, spin) => sum + spin, 0) / spins.length },
      last = trail.at(-1);
    if (
      !last ||
      Math.abs(now.temperature - last.temperature) + Math.abs(now.push - last.push) > 1e-3 ||
      Math.abs(now.pull - last.pull) > 0.01
    ) {
      trail = [...trail.slice(1 - longest), now];
    }
    return { ...now, trail };
  };
}
