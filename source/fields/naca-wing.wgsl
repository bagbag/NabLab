// The NACA 0012 of model/naca-wing.ts with a closed trailing edge, in chords: the nose at (0, 0), the trailing edge at (1, 0).
// Half the section's thickness at s² of the chord, and its first two derivatives in s, in chords. In the root of the place along
// the chord the round nose is a smooth curve.
fn section_half(s: f32) -> vec3f {
  let t = s * s;
  return 0.6 * vec3f(
    s * (0.2969 + s * (-0.1260 + t * (-0.3516 + t * (0.2843 - 0.1036 * t)))),
    0.2969 + s * (-0.2520 + t * (-1.4064 + t * (1.7058 - 0.8288 * t))),
    -0.2520 + t * (-4.2192 + t * (8.5290 - 5.8016 * t)),
  );
}
// At least how far outside a point lies.
fn section_box(p: vec2f) -> f32 {
  return length(max(abs(p - vec2f(0.5, 0.0)) - vec2f(0.5, 0.0601), vec2f(0.0)));
}
// How deep a point lies in the section, negative outside.
fn section_depth(p: vec2f) -> f32 {
  let q = vec2f(p.x, abs(p.y));
  let start = sqrt(clamp(q.x, 0.0, 1.0));
  let inside = q.x > 0.0 && q.x < 1.0 && q.y < section_half(start).x;
  // Newton's way to the nearest point of the curve.
  var s = start;
  for (var k = 0; k < 5; k++) {
    let skin = section_half(s);
    let gap = vec2f(s * s, skin.x) - q;
    let steep = 4.0 * s * s + skin.y * skin.y;
    s = clamp(s - (2.0 * s * gap.x + skin.y * gap.y) / max(steep, steep + 2.0 * gap.x + skin.z * gap.y), 0.0, 1.0);
  }
  let away = length(vec2f(s * s, section_half(s).x) - q);
  return select(-away, away, inside);
}
