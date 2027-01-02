/** What the blades' edges of a wheel sweep, too fast to be seen: see-through, with faint bands round the shaft. */
@vertex fn veil_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) band: u32) -> Grain {
  if (engine.boost != 1.0 || engine.turbo_blurs < 0.5) { return Grain(vec4f(0.0, 0.0, 2.0, 1.0), vec2f(0.0), 0.0, vec4f(0.0)); }
  let driven = band >= 8u;
  let edge = band % 8u + (corner & 1u);
  let t = f32(edge) / 8.0;
  let wide = select(boosted.wheels.y, boosted.wheels.w, driven);
  let at = select(boosted.wheels.x - 0.52 * wide + 0.64 * wide * t * t * t, boosted.wheels.z + 0.55 * wide - 0.75 * wide * t, driven);
  let out = wide * select(0.74 + 0.26 * t * t, 0.72 + 0.28 * t, driven);
  let round_ = 6.2832 * f32(corner >> 1u) / 64.0;
  let way = vec3f(0.0, cos(round_), sin(round_));
  let own = vec3f(at, boosted.shaft + select((engine.rim - LAID_RIM) * UNIT, 0.0, WANKEL), 0.0) + out * way;
  let toward = normalize(eye.at.xyz - own);
  let metal = select(vec3f(0.80, 0.82, 0.85), vec3f(0.42, 0.33, 0.24), driven);
  let lit = 0.25 + 0.75 * pow(max(0.0, dot(way, toward)), 3.0);
  let banded = 0.16 + 0.2 * hash(vec2f(f32(edge), f32(driven)));
  return Grain(shown_at(own), vec2f(0.0), dot(own - eye.at.xyz, eye.ahead.xyz), vec4f(metal * lit, banded));
}
