/** Chance for an engine's cycles: a row between 0 and 1 that is the same in every run, and factors off 1 by about so much,
 * seldom by over twice of it. */
export function createChance() {
  let seed = 1;
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}
export const createAbout =
  (chance = createChance()) =>
  (much: number) =>
    1 + much * 1.4 * (chance() + chance() + chance() - 1.5);
