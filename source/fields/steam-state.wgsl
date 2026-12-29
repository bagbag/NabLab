// Water and steam in balance: the formulas of model/steam-state.ts come here as polynomials of the fourth root of the
// pressure (`SATURATION`, by runtime/steam-line-chip.ts). J/kg count from FLOOR, or 32 bits would lose what the pressure is made of.

/** By that root: °C at which water boils, kg/m³ of saturated steam, and how both grow with it. */
fn saturation(root: f32) -> vec4f {
  let x = (clamp(root, 0.5, 3.2) - SATURATION_MIDDLE) / SATURATION_HALF;
  var value = vec2f(0.0);
  var grows = vec2f(0.0);
  SATURATION;
  return vec4f(value, grows / SATURATION_HALF);
}
fn root_of(pressure: f32) -> f32 { return sqrt(sqrt(max(pressure, 1.0) * 1e-5)); }
/** Pa of steam of this density that holds so many J in a cubic metre. */
fn pressure_of(density: f32, holds: f32) -> f32 {
  let alone = (DRY - 1.0) * holds;
  let dry = root_of(alone);
  if (alone > 0.0 && density <= saturation(dry).y) { return alone; }
  // Wet: the pressure at which water and steam together hold this much.
  var root = max(dry, 0.669);
  for (var k = 0; k < 5; k++) {
    let at = saturation(root);
    let boiling = FLOOR - 4200.0 * at.x;
    let square = root * root;
    let off = 1e5 / (DRY - 1.0) * square * square - boiling * (density - at.y) - holds;
    let slope = 4e5 / (DRY - 1.0) * square * root + 4200.0 * at.z * (density - at.y) + boiling * at.w;
    root = clamp(root - off / slope, 0.5, 3.2);
  }
  return 1e5 * root * root * root * root;
}
/** J/kg of steam of this density and pressure. */
fn inner_of(density: f32, pressure: f32) -> f32 {
  let at = saturation(root_of(pressure));
  return (pressure / (DRY - 1.0) - max(0.0, density - at.y) * (FLOOR - 4200.0 * at.x)) / density;
}
/** The power of the density with which its pressure rises as it is squeezed: wet steam by Zeuner. */
fn stiff_of(density: f32, pressure: f32) -> f32 {
  let full = saturation(root_of(pressure)).y;
  return select(1.035 + 0.1 * full / density, DRY, density <= full);
}
