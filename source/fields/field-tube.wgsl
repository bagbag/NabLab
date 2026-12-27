// After field-air.wgsl: a shock tube on its stand, a glass tube between two flanges with a diaphragm in a clamp, and under
// it, place under place, the pressure and the density along it on a screen with the exact solution dashed over them.
fn tube_box() -> vec4f { return air.things[0]; } // middle and half sizes, in the world
fn tube_screen() -> vec4f { return air.things[1]; }
fn tube_fronts() -> vec4f { return air.things[2]; } // the fan's two ends, the contact and the shock, in the world's x
fn tube_pressures() -> vec4f { return air.things[3]; } // left, between the fan and the shock, right; then the screen's top
fn tube_densities() -> vec4f { return air.things[4]; } // left, left and right of the contact, right
// The diaphragm's x, 1 while it holds, how much of the exact solution shows, the densities' top.
fn tube_state() -> vec4f { return air.things[5]; }

@fragment
fn tube_backdrop(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.shrink);
  let soft = length(v_world((pixel.xy + vec2f(1.0, 0.0)) * air.shrink) - world);
  let tube = tube_box();
  let lamp = (world - vec2f(tube.x, tube.y - 0.32)) * vec2f(0.75, 1.25);
  var colour = mix(vec3f(0.05, 0.075, 0.095), vec3f(0.006, 0.01, 0.017), smoothstep(0.05, 1.0, length(lamp)));
  // Tiles on the wall.
  let tile = abs(fract(world / vec2f(0.12, 0.06) + vec2f(0.5 * f32(i32(floor(world.y / 0.06)) & 1), 0.0)) - 0.5);
  let joint = max(smoothstep(0.5 - 0.012 - soft / 0.12, 0.5, tile.x), smoothstep(0.5 - 0.024 - soft / 0.06, 0.5, tile.y));
  colour *= 1.0 - 0.22 * joint;
  // The stand: two posts under the flanges, a rail behind.
  for (var side = -1.0; side < 2.0; side += 2.0) {
    let post = air_box(world - vec2f(tube.x + side * 0.92 * tube.z, tube.y + 0.6), vec2f(0.011, 0.6));
    let round_ = 1.0 - abs(world.x - tube.x - side * 0.92 * tube.z) / 0.011;
    colour = mix(colour, vec3f(0.05, 0.06, 0.07) * (0.4 + 1.6 * max(round_, 0.0)), air_cover(post, soft));
  }
  return vec4f(colour, 1.0);
}

// Cold gas is blue, gas at rest sea green, hot gas orange.
fn tube_tint(temperature: f32) -> vec3f {
  let warm = log2(temperature);
  let cool = mix(vec3f(0.03, 0.12, 0.75), vec3f(0.03, 0.42, 0.42), smoothstep(-0.55, 0.1, warm));
  return mix(cool, mix(vec3f(0.75, 0.32, 0.06), vec3f(1.2, 0.3, 0.05), smoothstep(0.55, 1.6, warm)), smoothstep(0.32, 0.56, warm));
}

fn tube_exact(x: f32) -> vec2f {
  let fronts = tube_fronts();
  let p = tube_pressures();
  let rho = tube_densities();
  if (x < fronts.x) { return vec2f(p.x, rho.x); }
  if (x < fronts.y) {
    // In the fan the speed of sound falls evenly.
    let sound = mix(1.0, pow(p.y / p.x, 1.0 / 7.0), (x - fronts.x) / max(fronts.y - fronts.x, 1e-6));
    return vec2f(p.x * pow(sound, 7.0), rho.x * pow(sound, 5.0));
  }
  if (x < fronts.z) { return vec2f(p.y, rho.y); }
  if (x < fronts.w) { return vec2f(p.y, rho.z); }
  return vec2f(p.z, rho.w);
}
// Pressure and density in the tube's middle, against the gas at rest.
fn tube_live(x: f32) -> vec2f {
  let gas = air_smooth(airState, air_cell(vec2f(x, tube_box().y)));
  return vec2f(gas.z, gas.z / gas.w);
}
// How much of a line `wide` pixels thick covers a height, given the curve's heights a little to both sides of it.
fn tube_line(y: vec2f, a: vec2f, b: vec2f, dot_: f32, wide: f32) -> vec2f {
  let away = max(max(min(a, b) - y, y - max(a, b)), vec2f(0.0)) / dot_;
  return 1.0 - smoothstep(vec2f(0.5 * wide - 0.5), vec2f(0.5 * wide + 0.7), away);
}

fn tube_steel(across: f32) -> vec3f {
  let v = across * 0.5 + 0.5;
  return mix(vec3f(0.09, 0.1, 0.115), vec3f(0.6, 0.63, 0.66), exp(-40.0 * (v - 0.27) * (v - 0.27))) * (0.55 + 0.45 * (1.0 - smoothstep(0.7, 1.0, v))) + vec3f(0.05) * smoothstep(0.75, 0.95, v);
}

@fragment
fn tube_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let tube = tube_box();
  let state = tube_state();
  var colour = textureSampleLevel(airBackdrop, airLinear, pixel.xy / view.transform1.yz, 0.0).rgb;
  let q = world - tube.xy;
  let v = q.y / tube.w;

  if (abs(v) < 1.14 && abs(q.x) < tube.z + 0.03) {
    if (abs(v) < 1.0 && abs(q.x) < tube.z) {
      let gas = air_smooth(airState, air_cell(vec2f(world.x, world.y)));
      let deep = sqrt(1.0 - v * v);
      let dense = gas.z / gas.w;
      let bend = gas.x / (0.05 + abs(gas.x));
      if (air.knife > 1.5 && air.knife < 2.5) {
        discard;
      }
      if (air.knife > 2.5) {
        // It starts with ten times the pressure on the other side, more than any blast here.
        colour = push_colours(gas.z - 1.0, 5.0);
      } else if (air.knife > 0.5) {
        colour = air_bare(vec4f(0.6 * gas.xy, gas.zw), pixel.xy);
      } else {
        colour = colour * 0.6 + tube_tint(gas.w) * (0.1 + 1.0 * (1.0 - exp(-0.22 * dense))) * (0.35 + 0.65 * deep);
        colour *= 1.0 - 0.75 * bend;
      }
      // What the round glass mirrors of the lamp above and the bench below.
      colour += vec3f(0.55, 0.62, 0.66) * exp(-900.0 * (v + 0.66) * (v + 0.66)) * 0.5;
      colour += vec3f(0.35, 0.42, 0.46) * exp(-160.0 * (v + 0.5) * (v + 0.5)) * 0.13;
      colour += vec3f(0.3, 0.34, 0.36) * exp(-1100.0 * (v - 0.8) * (v - 0.8)) * 0.3;
    }
    // The glass wall, seen edge on.
    let wall = abs(abs(v) - 1.03);
    colour = mix(colour, vec3f(0.24, 0.33, 0.36) * (1.25 - 0.5 * v), (1.0 - smoothstep(0.03 - 1.5 * dot_ / tube.w, 0.03 + 1.5 * dot_ / tube.w, wall)) * 0.85);
  }
  if (abs(v) < 1.4) {
    // Flanges at the ends and the clamp that holds the diaphragm.
    let clamp_ = vec2f(world.x - state.x, q.y);
    let gap = 0.0045;
    if (abs(clamp_.x) < gap && abs(v) < 1.0) {
      colour *= 0.55;
    }
    // The copper foil bulges away from the higher pressure; burst, its petals are bent back against the glass.
    let bulge = 0.009 * (1.0 - v * v) * state.y;
    let foil = abs(clamp_.x - bulge);
    if (state.y > 0.0 && abs(v) < 1.0) {
      colour = mix(colour, vec3f(1.0, 0.42, 0.16) * (0.5 + 0.8 * exp(-8.0 * (v + 0.4) * (v + 0.4))), air_cover(foil - 0.0026, dot_));
    } else if (abs(v) < 1.0) {
      let petal = (1.0 - abs(v)) * tube.w;
      let curl = abs(clamp_.x - 0.05 * sqrt(max(petal, 0.0) / 0.03)) * 0.55;
      colour = mix(colour, vec3f(0.75, 0.3, 0.12) * (1.1 - 0.5 * v), air_cover(curl - 0.0016, dot_) * step(petal, 0.03));
    }
    for (var side = -1.0; side < 2.0; side += 2.0) {
      let ring = air_box(clamp_ - vec2f(side * (gap + 0.007), 0.0), vec2f(0.007, 1.24 * tube.w)) - 0.002;
      let rim = max(ring, tube.w - abs(q.y));
      colour = mix(colour, tube_steel(q.y / (1.24 * tube.w)), air_cover(rim, dot_));
      // Over the glass only its shade shows.
      colour *= 1.0 - 0.35 * air_cover(ring, dot_) * step(abs(v), 1.0);
      let end = air_box(q - vec2f(side * (tube.z + 0.014), 0.0), vec2f(0.014, 1.3 * tube.w)) - 0.003;
      colour = mix(colour, tube_steel(q.y / (1.3 * tube.w)), air_cover(end, dot_));
      for (var up = -1.0; up < 2.0; up += 2.0) {
        let bolt = air_box(q - vec2f(side * (tube.z - 0.006), up * 1.18 * tube.w), vec2f(0.012, 0.006)) - 0.001;
        colour = mix(colour, tube_steel(up * 0.6) * 0.8, air_cover(bolt, dot_));
      }
    }
  }

  // The screen.
  let screen = tube_screen();
  let s = world - screen.xy;
  if (any(abs(s) > screen.zw + 0.03)) {
    return vec4f(max(colour, vec3f(0.0)), 1.0);
  }
  let frame = air_box(s, screen.zw + vec2f(0.012, 0.012)) - 0.012;
  colour = mix(colour, vec3f(0.055, 0.065, 0.075), air_cover(frame, dot_));
  let glass = air_box(s, screen.zw + vec2f(0.006, 0.006)) - 0.006;
  colour = mix(colour, vec3f(0.004, 0.009, 0.013), air_cover(glass, dot_));
  if (abs(s.x) < screen.z && abs(s.y) < screen.w) {
    let lines = abs(fract(vec2f(s.x + screen.z, s.y + screen.w) / vec2f(0.1, 0.25 * 2.0 * screen.w) + 0.5) - 0.5) * vec2f(0.1, 0.5 * screen.w);
    colour += vec3f(0.018, 0.035, 0.04) * (1.0 - smoothstep(0.4 * dot_, 1.4 * dot_, min(lines.x, lines.y)));
    // 0 is a little above the screen's lower edge and the highest value a little below its top.
    let top = vec2f(tube_pressures().w, state.w);
    let level = vec2f(screen.w - 0.06 * screen.w - s.y) / (1.8 * screen.w);
    let one = dot_ / (1.8 * screen.w);
    let a = tube_live(world.x - 0.5 * dot_) / top;
    let b = tube_live(world.x + 0.5 * dot_) / top;
    let live = tube_line(level, a, b, one, 3.0);
    let halo = exp(-max(max(min(a, b) - level, level - max(a, b)), vec2f(0.0)) / (7.0 * one));
    let amber = vec3f(1.5, 0.62, 0.1);
    let blue = vec3f(0.12, 0.62, 1.4);
    colour += amber * 0.12 * halo.x + blue * 0.12 * halo.y;
    colour = mix(colour, blue, live.y);
    colour = mix(colour, amber, live.x);
    let dash = smoothstep(0.42, 0.5, abs(fract(world.x / (12.0 * dot_)) - 0.5) + 0.2);
    let exact = tube_line(level, tube_exact(world.x - 0.5 * dot_) / top, tube_exact(world.x + 0.5 * dot_) / top, one, 1.4);
    colour = mix(colour, vec3f(1.1), max(exact.x, exact.y) * dash * state.z);
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
