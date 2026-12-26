// A magnet table seen from above (runtime/field-filings.ts): paper, iron filings, and the pieces on them. The field is the
// magnets' formula (fields/magnet-table.wgsl, composed before this file) plus what the grid says the iron adds.
//
// The filings are placed anew every frame from the field alone. That they gather in chains along the field lines and crowd
// to the poles is a rule for the picture, not a simulation of filings that touch.

struct Filings {
  // Device pixels of the sheet's middle, then of one table unit along x and along y.
  middle: vec2f, along: vec2f, down: vec2f,
  raster: vec2f,
  // Half the sheet's size in table units; its height is 1.
  sheet: vec2f,
  nodes: vec2f,
  // Filings over the sheet, and those on the pieces' rims.
  homes: u32, tufts: u32,
  // The word where the iron's share starts in `added`: a plane each of potential, field x and field y.
  word: u32,
  // The share of its way to a new place a filing goes in this frame; 1 puts it there.
  ease: f32,
  // Scene seconds since the last frame.
  dt: f32,
  pad: f32,
  // Beside a brake's lanes: the floor and the start line; 0 on a table.
  track: vec2f,
}
@group(0) @binding(0) var<uniform> filings: Filings;
@group(0) @binding(1) var<storage, read> magnets: MagnetTable;
