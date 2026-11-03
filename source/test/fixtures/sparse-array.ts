/** An array of the given length whose slots are holes, which `Array.from({ length })` would fill with `undefined`. */
export function sparseArray<T = unknown>(length: number): T[] {
  const values: T[] = [];
  values.length = length;
  return values;
}
