// What the solver and the picture of the locomotive share. runtime/steam-grid.ts puts the sizes and `Machine` in front.
const PI = 3.14159265;
const ROUND = 2.0 * PI;
/** m that the piston is from its far left. */
fn piston_at(angle: f32) -> f32 {
  let across = CRANK * sin(angle);
  return CRANK * (1.0 - cos(angle)) + ROD - sqrt(ROD * ROD - across * across);
}
/** °C at which water boils under this pressure. */
fn boiling_at(bar: f32) -> f32 {
  let rise = log(bar / 1.01325);
  return 1.0 / (0.0026798874 - rise / 4977.3 - 2.402e-6 * rise * rise) - 273.15;
}
// ---- The track, by `locoHill` ----
fn bump(x: f32, a: vec4f) -> f32 { return max(0.0, min(1.0, min((x - a.x) / (a.y - a.x), (a.w - x) / (a.w - a.z)))); }
fn along(place: f32) -> f32 { return place - HILL_LONG * floor(place / HILL_LONG); }
/** Rise a metre, and m above the valley. */
fn slope_at(place: f32) -> f32 { return STEEPEST * (bump(along(place), HILL_UP) - EVENS * bump(along(place), HILL_DOWN)); }
fn climbed(x: f32, a: vec4f) -> f32 {
  let rise = max(0.0, min(x, a.y) - a.x);
  let fall = max(0.0, min(x, a.w) - a.z);
  return rise * rise / (2.0 * (a.y - a.x)) + max(0.0, min(x, a.z) - a.y) + fall - fall * fall / (2.0 * (a.w - a.z));
}
fn height_at(place: f32) -> f32 { return STEEPEST * (climbed(along(place), HILL_UP) - EVENS * climbed(along(place), HILL_DOWN)); }
