// Scaled Detail, shared by the fill and the draw: how device pixels map onto the art texture's sub-rectangle.
// margin: field kept past each window edge, so stencils, gate samples and quads there read real values.
struct ArtTexels { toTexel: vec2<f32>, size: vec2<i32>, margin: vec2<f32>, }
// Bindings 0 and 1 of this group are viewSegmentsOut and viewIndirect; no art entry uses those.
@group(1) @binding(2) var<uniform> artTexels: ArtTexels;
// A NaN pattern, which no valid value can hold: fp_pair and fp_scalar reject every non-finite value.
const ART_NOT_VALID = 0x7fc00001u;
