export function formatSampleValue(value: number): string {
  return Math.abs(value) < 0.005 ? '0.00' : value.toFixed(2);
}

/** Even integer index selection shared by legacy and GPU sample-value labels. */
export function scalarValueIndices(first: number, last: number, stride: number): number[] {
  if (![first, last, stride].every(Number.isInteger) || stride < 1) {
    throw new Error('Value indices require integer bounds and positive stride');
  }
  if (first > last) {
    return [];
  }
  const intervals = Math.floor((last - first) / stride);
  return intervals === 0
    ? [Math.round((first + last) / 2)]
    : Array.from({ length: intervals + 1 }, (_, i) => Math.round(first + (i * (last - first)) / intervals));
}
