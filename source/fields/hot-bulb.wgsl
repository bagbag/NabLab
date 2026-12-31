// The blowlamp's flame over the finished picture (model/hot-bulb-parts.ts): a blue cone from its burner, and where it
// strikes the bulb an orange tongue that licks round it. Drawn: how it flickers.
struct Torch { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) far: f32 }
@vertex fn torch_vertex(@builtin(vertex_index) corner: u32) -> Torch {
  let p = BURNER.xy + (vec2f(f32(corner & 1u), f32(corner >> 1u)) * vec2f(3.0, 3.0) - vec2f(1.6, 0.4));
  let there = shown_at(vec3f(p, BURNER.z));
  return Torch(vec4f(there.xy, there.zw), p, dot(vec3f(p, BURNER.z) - eye.at.xyz, eye.ahead.xyz));
}
@fragment fn torch_fragment(in: Torch) -> @location(0) vec4f {
  if (engine.lamp < 0.5 || in.far - 0.3 > far_at(vec2i(in_picture(in.at).xy))) { discard; }
  let t = engine.time;
  let to = normalize(HOT_AT.xy - BURNER.xy);
  let q = in.p - BURNER.xy;
  let along_ = dot(q, to);
  let off = dot(q, vec2f(-to.y, to.x));
  // Up to the bulb's face, where it spreads.
  let meets = distance(HOT_AT.xy, BURNER.xy) - HOT_R;
  let flicker = soft3(vec3f(in.p * 4.0 - to * t * 14.0, t)) - 0.5;
  let cone = exp(-pow(off / (0.07 + 0.16 * saturate(along_ / meets) + 0.08 * flicker), 2.0))
    * smoothstep(-0.02, 0.06, along_) * smoothstep(meets + 0.12, meets - 0.25, along_);
  let core = exp(-pow(off / 0.055, 2.0)) * smoothstep(-0.02, 0.04, along_) * smoothstep(0.55, 0.15, along_);
  // Round the bulb's underside and up its sides.
  let round_ = in.p - HOT_AT.xy;
  let d = length(round_);
  let side = acos(clamp(dot(round_ / d, -to), -1.0, 1.0));
  let tongue = exp(-pow((d - HOT_R - 0.07 - 0.1 * flicker) / 0.11, 2.0)) * smoothstep(1.9 + 1.4 * flicker, 0.3, side);
  let light = vec3f(0.12, 0.30, 1.0) * cone * 1.1 + vec3f(0.55, 0.75, 1.0) * core * 1.6 + vec3f(1.1, 0.42, 0.06) * tongue * (0.8 + flicker);
  let cover = saturate(max(max(0.5 * cone, core), 0.7 * tongue));
  return vec4f(pow(exposed(light), vec3f(2.2)) * min(1.0, cover * 1.4), cover * 0.8);
}
