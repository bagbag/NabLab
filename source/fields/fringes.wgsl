// The Forces view of every scene whose model knows its loads: what a loaded plastic model between crossed filters shows.
/** How often the colours have gone round at a load: the first round comes soonest, and there are never more than four. */
fn rounds_at(load: f32) -> f32 { return load / (1.0 + 0.25 * load); }
/** White light through a loaded model between crossed filters: dark without load, then colours that wash out. `step` is
 * how many rounds go by in a pixel: bands finer than the pixels turn to a pale shine. */
fn fringes(rounds: f32, step: f32) -> vec3f {
  let wave = sin(3.1415927 * rounds * vec3f(0.88, 1.04, 1.26));
  return mix(vec3f(0.62, 0.60, 0.56), wave * wave, exp(-0.03 * rounds * rounds - 1.21 * step * step));
}
