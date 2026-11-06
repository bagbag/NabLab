// Pure cell math. Values and endpoints use TL, TR, BR, BL order and local cell
// coordinates. The caller owns field access, validation and any raster mapping.
struct MsCell {
  code: u32,
  center: f32,
  connect_high: u32,
  segment_count: u32,
  first_start: vec2f,
  first_end: vec2f,
  second_start: vec2f,
  second_end: vec2f,
}

// Values this close to the level are float underflow, not a measured crossing (a Float32 field that runs
// out of range reads -9e-31 beside an exact 0). Same floor as ART_SLOPE_FLOOR in field-art.wgsl.
const MS_LEVEL_FLOOR = 1e-30;

fn ms_cell(values: vec4f, threshold: f32, ambiguity: u32) -> MsCell {
  let high = vec4<bool>(
    values.x >= threshold,
    values.y >= threshold,
    values.z >= threshold,
    values.w >= threshold,
  );
  var code = 0u;
  for (var i = 0u; i < 4u; i++) {
    if (high[i]) { code |= 1u << i; }
  }

  // Keep the source expression's left-to-right Float32 additions.
  let center = ((values.x + values.y) + values.z + values.w) * 0.25;
  let connect_high = ambiguity == 1u || (ambiguity == 0u && center >= threshold);
  var result = MsCell(code, center, select(0u, 1u, connect_high), 0u,
    vec2f(0.0), vec2f(0.0), vec2f(0.0), vec2f(0.0));

  if (all(abs(values - vec4f(threshold)) < vec4f(MS_LEVEL_FLOOR))) { return result; }

  let corners = array<vec2f, 4>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0),
    vec2f(1.0, 1.0), vec2f(0.0, 1.0),
  );
  var edges: array<vec2f, 4>;
  var ids: array<u32, 4>;
  var count = 0u;
  for (var i = 0u; i < 4u; i++) {
    let j = (i + 1u) % 4u;
    if (high[i] != high[j]) {
      let fraction = (threshold - values[i]) / (values[j] - values[i]);
      edges[i] = corners[i] + (corners[j] - corners[i]) * fraction;
      ids[count] = i;
      count++;
    }
  }

  if (count == 2u) {
    result.segment_count = 1u;
    result.first_start = edges[ids[0]];
    result.first_end = edges[ids[1]];
  } else if (count == 4u) {
    result.segment_count = 2u;
    if (connect_high == high.x) {
      result.first_start = edges[0];
      result.first_end = edges[1];
      result.second_start = edges[2];
      result.second_end = edges[3];
    } else {
      result.first_start = edges[0];
      result.first_end = edges[3];
      result.second_start = edges[1];
      result.second_end = edges[2];
    }
  }
  return result;
}
