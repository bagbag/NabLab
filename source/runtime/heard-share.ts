/**
 * How much of a cell is heard at a microphone, as `heardShare` in model/microphone.ts, and at which ear: 1 for the right one.
 * All places are in cells.
 */
export const heardShareWgsl = /* wgsl */ `
fn heard_share(cell: vec2f, at: vec2f, start: vec2f, least: f32) -> f32 {
  return length(vec3f(cell - start, least)) / length(vec3f(cell - at, least));
}
fn heard_ear(cell: vec2f, at: vec2f) -> u32 { return u32(cell.x >= at.x); }`;

/** Where a microphone hangs, and where it starts, in cells of a grid. */
export type HeardAt = readonly [at: readonly [number, number], start: readonly [number, number]];
