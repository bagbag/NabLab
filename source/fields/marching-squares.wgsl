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
  // Asymptotic decider (3u): the bilinear saddle value against the level, from offsets so near-level corners
  // don't cancel. Only a saddle cell (code 5 or 10) is read, where the high pair's offsets are >= 0 and the low
  // pair's < 0, so the denominator sums four magnitudes, two of them nonzero, and is never zero.
  let offsets = values - vec4f(threshold);
  let saddle = (offsets.x * offsets.z - offsets.y * offsets.w) / (offsets.x + offsets.z - offsets.y - offsets.w);
  let connect_high = ambiguity == 1u ||
    (ambiguity == 0u && center >= threshold) ||
    (ambiguity == 3u && (code == 5u || code == 10u) && saddle >= 0.0);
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

// Distance from `point` to the line through a and b, signed positive on the side of `toward`.
fn ms_side(point: vec2f, a: vec2f, b: vec2f, toward: vec2f) -> f32 {
  let delta = b - a;
  let normal = vec2f(-delta.y, delta.x) / length(delta);
  return dot(point - a, normal) * sign(dot(toward - a, normal));
}

// Signed distance in cell units from a local `point` to the cell's outline, positive in its high region: the
// region ms_cell's segments bound, so a fill follows the same corners and saddle rule as the line.
fn ms_high_distance(cell: MsCell, threshold: f32, point: vec2f) -> f32 {
  let far = 1e6;
  let corners = array<vec2f, 4>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));
  if (cell.segment_count == 0u) {
    // All corners on one side, or all within MS_LEVEL_FLOOR of the level, where the center decides.
    return select(-far, far, cell.code == 15u || (cell.code != 0u && cell.center >= threshold));
  }
  let first = cell.first_end - cell.first_start;
  if (cell.segment_count == 1u) {
    // A lone high corner exactly on the level makes a point segment: the high piece has no area.
    if (all(first == vec2f(0.0))) { return -far; }
    // The corner farthest from the line is never on it, so it tells which side is high.
    var farthest = 0u;
    var reach = -1.0;
    for (var i = 0u; i < 4u; i++) {
      let distance = abs(first.x * (corners[i].y - cell.first_start.y) - first.y * (corners[i].x - cell.first_start.x));
      if (distance > reach) { reach = distance; farthest = i; }
    }
    let side = ms_side(point, cell.first_start, cell.first_end, corners[farthest]);
    return select(-side, side, ((cell.code >> farthest) & 1u) != 0u);
  }
  // A saddle: each segment cuts off one corner, by ms_cell's pairing TR and BL when it connects TL's class, else TL
  // and BR. The middle lies away from those corners and is high exactly when the saddle connects high corners.
  let keep = (cell.connect_high == 1u) == ((cell.code & 1u) != 0u);
  let second = cell.second_end - cell.second_start;
  var middle = far;
  if (any(first != vec2f(0.0))) {
    middle = min(middle, -ms_side(point, cell.first_start, cell.first_end, corners[select(0u, 1u, keep)]));
  }
  if (any(second != vec2f(0.0))) {
    middle = min(middle, -ms_side(point, cell.second_start, cell.second_end, corners[select(2u, 3u, keep)]));
  }
  return select(-middle, middle, cell.connect_high == 1u);
}
