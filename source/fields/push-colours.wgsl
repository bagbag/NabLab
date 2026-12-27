// What pushes and what pulls, in every scene that shows it: orange where `over` is positive, blue where it is negative, dark at
// rest. At `half_` the scale is about half through. Weak pushes count for more than they would and strong ones for less, so
// that one scale does for both.
fn push_colours(over: f32, half_: f32) -> vec3f {
  let much = pow(abs(over) / (abs(over) + half_), 0.7);
  let rest = vec3f(0.01, 0.014, 0.028);
  let push = mix(mix(mix(rest, vec3f(0.5, 0.045, 0.025), smoothstep(0.0, 0.3, much)), vec3f(1.0, 0.32, 0.035), smoothstep(0.25, 0.6, much)), vec3f(1.5, 1.2, 0.55), smoothstep(0.6, 0.95, much));
  let pull = mix(mix(rest, vec3f(0.02, 0.17, 0.85), smoothstep(0.0, 0.4, much)), vec3f(0.25, 0.9, 1.3), smoothstep(0.4, 0.75, much));
  return select(pull, push, over > 0.0);
}
