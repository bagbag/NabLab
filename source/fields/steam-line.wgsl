// Gas along pipes in slices: the Euler equations with the scheme of grid-gas-dynamics.wgsl (MUSCL-Hancock with the HLLC flux; Toro,
// Riemann Solvers and Numerical Methods for Fluid Dynamics, 3rd ed., 2009). A pipe of one slice is a chamber: its gas has one
// pressure and stands still. An opening's jet is lost in what it comes into. One invocation for each slice, and one for each opening.
// All stands in workgroup memory; reading that takes as long as some fifty sums, so what is needed is read at once and worked
// out without branches. In front of this come SLICES, PIPES, OPENINGS, LEVELS, WIDEST and what the gas does: `pressure_of`,
// `inner_of`, `stiff_of`. Whoever uses it says what `reservoir` holds.
struct Laid { first: i32, slices: i32, area: f32, slice: f32, }
struct Hole { // an opening, for both of its places: the pipe (or a reservoir, below 0), the slice, the pipe's first
  // slice and m², and its near end (0), its far end (1) or a hole in its side (2)
  pipes: vec2i, slices: vec2i, firsts: vec2i, area: vec2f, ends: vec2i, own: i32, spare: i32,
}
struct Moving { // a pipe now: its slices, m, m/s of its piston, a mean of the Pa on it, the J it got; m³/s and kg m/s a second into both ends
  now: i32, long: f32, speed: f32, push: f32, work: f32,
  // Single numbers: a write to one half of a pair may write both, and two openings can be at work on both ends.
  near_end: f32, far_end: f32, near_jet: f32, far_jet: f32,
}
var<workgroup> held: array<vec4f, SLICES>; // kg, kg m/s, J, and m³/s through holes in its side
var<workgroup> gas: array<vec4f, SLICES>; // kg/m³, m/s, Pa and m³; within a step what crosses the near side
var<workgroup> far: array<vec4f, SLICES>; // the gas at the far side half a step on, and how stiff it is
var<workgroup> pipes: array<Moving, PIPES>;
var<workgroup> areas: array<vec2f, OPENINGS>; // m² forwards and back
var<workgroup> went: array<f32, OPENINGS>; // kg in this run
var<workgroup> fastest: atomic<u32>; // 0 and `more` 1 before a run
var<workgroup> more: u32;

fn wall_pressure(d: f32, p: f32, against: f32, stiff: f32) -> f32 {
  if (against <= 0.0) {
    return p * pow(max(0.0, 1.0 + 0.5 * (stiff - 1.0) * against / sqrt(stiff * p / d)), 2.0 * stiff / (stiff - 1.0));
  }
  let s = against * against * 0.5 * (stiff + 1.0) * d;
  return p + 0.5 * (s + sqrt(s * s + 4.0 * s * p * (1.0 + (stiff - 1.0) / (stiff + 1.0))));
}
fn gentler(a: f32, b: f32) -> f32 { return select(0.0, select(b, a, abs(a) < abs(b)), a * b > 0.0); }
/** What goes from one slice to the next, for each square metre a second: HLLC. */
fn between(l: vec4f, r: vec4f) -> vec3f {
  let cl = sqrt(l.w * l.z / l.x);
  let cr = sqrt(r.w * r.z / r.x);
  let star = max(0.0, 0.5 * (l.z + r.z) - 0.125 * (r.y - l.y) * (l.x + r.x) * (cl + cr));
  let sl = l.y - cl * sqrt(1.0 + (0.5 + 0.5 / l.w) * max(0.0, star / l.z - 1.0));
  let sr = r.y + cr * sqrt(1.0 + (0.5 + 0.5 / r.w) * max(0.0, star / r.z - 1.0));
  let middle = (r.z - l.z + l.x * l.y * (sl - l.y) - r.x * r.y * (sr - r.y)) / (l.x * (sl - l.y) - r.x * (sr - r.y));
  let left = middle >= 0.0;
  let g = select(r, l, left);
  let s = select(sr, sl, left);
  let e = g.x * (inner_of(g.x, g.z) + 0.5 * g.y * g.y);
  var flux = vec3f(g.x * g.y, g.x * g.y * g.y + g.z, (e + g.z) * g.y);
  if (select(sr > 0.0, sl < 0.0, left)) {
    let dense = g.x * (s - g.y) / (s - middle);
    flux += s * vec3f(dense - g.x, dense * middle - g.x * g.y,
      dense * (e / g.x + (middle - g.y) * (middle + g.z / (g.x * (s - g.y)))) - e);
  }
  return flux;
}
/** One opening as a nozzle with the pressure that is left at the end of the step; at a pipe's end it answers the wave that comes in: kg, J and N s that went through forwards. */
fn pass_through(h: Hole, dt: f32) -> vec3f {
  let in_pipe = h.pipes >= vec2i(0);
  let p = max(h.pipes, vec2i(0));
  let i = max(h.slices, vec2i(0));
  let ga = gas[i.x];
  let gb = gas[i.y];
  let ha = held[i.x];
  let hb = held[i.y];
  let now = vec2i(pipes[p.x].now, pipes[p.y].now);
  let near_ends = vec2f(pipes[p.x].near_end, pipes[p.y].near_end);
  let far_ends = vec2f(pipes[p.x].far_end, pipes[p.y].far_end);
  let near_jets = vec2f(pipes[p.x].near_jet, pipes[p.y].near_jet);
  let far_jets = vec2f(pipes[p.x].far_jet, pipes[p.y].far_jet);
  let stiff = vec2f(far[i.x].w, far[i.y].w);
  let before = vec2f(gas[max(i.x - 1, 0)].y, gas[max(i.y - 1, 0)].y);
  let after = vec2f(gas[min(i.x + 1, SLICES - 1)].y, gas[min(i.y + 1, SLICES - 1)].y);
  let wides = areas[h.own];
  let still = reservoir(min(h.pipes.x, h.pipes.y));

  let d = vec2f(ga.x, gb.x);
  let u = vec2f(ga.y, gb.y);
  let own = vec2f(ga.z, gb.z);
  let room = vec2f(ga.w, gb.w);
  let c = sqrt(stiff * own / d);
  let chamber = now == vec2i(1);
  let is_far = h.ends == vec2i(1);
  let is_end = h.ends < vec2i(2);
  let ends = select(near_ends, far_ends, is_far);
  let meets = select(
    0.5 * (select(vec2f(0.0), before, i > h.firsts) - select(vec2f(0.0), after, i < h.firsts + now - 1)),
    select(-u, u, is_far) + ends / h.area, is_end);
  let press = select(vec2f(still.y), own + select(d * c * meets, vec2f(0.0), chamber), in_pipe);
  let yields = select(vec2f(0.0), select(c / (h.area * dt * select(vec2f(2.0), vec2f(1.0), is_end)), c * c / room, chamber), in_pipe);
  let gains = yields.x + yields.y;
  let ahead = press.x > press.y;
  let wide = select(wides.y, wides.x, ahead);
  let most = max(press.x, press.y);
  let gap = most - min(press.x, press.y);
  let from_pipe = select(in_pipe.y, in_pipe.x, ahead);
  let dense = select(still.x, select(d.y, d.x, ahead), from_pipe);
  let power = select(still.w, select(stiff.y, stiff.x, ahead), from_pipe);
  let holds = select(still.z, select((hb.z + gb.z * gb.w) / hb.x, (ha.z + ga.z * ga.w) / ha.x, ahead), from_pipe);
  let a = 1.0 - 1.0 / power;
  let chokes = pow(2.0 / (power + 1.0), 1.0 / a);
  let x = min(1.0 - chokes, gap / most);
  let less = log2(1.0 - x);
  // (1 - (1 - x)^a) / x, near 0 by its series: the difference would leave nothing of 32 bits.
  let by = select((1.0 - exp2(less * a)) / max(x, 0.01),
    a * (1.0 + (1.0 - a) / 2.0 * x * (1.0 + (2.0 - a) / 3.0 * x * (1.0 + (3.0 - a) / 4.0 * x))), x < 0.03);
  // `nozzle` over the root of the gap.
  let eager = wide * dt * exp2(less / power) * sqrt(2.0 / a * dense * most * by * min(1.0 / most, (1.0 - chokes) / max(gap, 1e-3)));
  let kg = 2.0 * eager * gap / (sqrt(gains * eager * gains * eager + 4.0 * gap) + gains * eager + 1e-9);
  let goes = select(-kg, kg, ahead);

  let gets = vec2f(-goes, goes);
  let comes = gets / (d * dt);
  // No gas goes through a pipe's end faster than its sound: it is squeezed instead.
  let ways = clamp(ends + comes, -h.area * c, h.area * c);
  let jets = select(near_jets, far_jets, is_far) + gets / dt * select(ways, -ways, is_far) / h.area;
  let mass = vec2f(ha.x, hb.x) + gets;
  let heat = vec2f(ha.z, hb.z) + gets * holds;
  if (in_pipe.x) {
    held[i.x] = vec4f(mass.x, ha.y + select(gets.x * u.x, 0.0, is_end.x || gets.x > 0.0), heat.x, ha.w + select(comes.x, 0.0, is_end.x));
    if (h.ends.x == 0) { pipes[p.x].near_end = ways.x; pipes[p.x].near_jet = jets.x; }
    if (h.ends.x == 1) { pipes[p.x].far_end = ways.x; pipes[p.x].far_jet = jets.x; }
    // The next opening of a chamber finds it as this one has left it.
    if (chamber.x) { take(i.x, mass.x / room.x, u.x, heat.x / room.x, room.x); }
  }
  if (in_pipe.y) {
    held[i.y] = vec4f(mass.y, hb.y + select(gets.y * u.y, 0.0, is_end.y || gets.y > 0.0), heat.y, hb.w + select(comes.y, 0.0, is_end.y));
    if (h.ends.y == 0) { pipes[p.y].near_end = ways.y; pipes[p.y].near_jet = jets.y; }
    if (h.ends.y == 1) { pipes[p.y].far_end = ways.y; pipes[p.y].far_jet = jets.y; }
    if (chamber.y) { take(i.y, mass.y / room.y, u.y, heat.y / room.y, room.y); }
  }
  return vec3f(goes, goes * holds, kg * sqrt(2.0 / a * most / dense * x * by));
}
/** Writes down what a slice's gas is like by what it holds in a cubic metre. Returns its sound. */
fn take(i: i32, density: f32, speed: f32, holds: f32, room: f32) -> f32 {
  let pressure = pressure_of(density, holds);
  let stiff = stiff_of(density, pressure);
  gas[i] = vec4f(density, speed, pressure, room);
  far[i].w = stiff;
  return sqrt(stiff * pressure / density);
}

/**
 * Lets the gas run for so many seconds, called by all invocations at once: `me` of them has slice `me` of pipe `of` and `hole`
 * in this `round`, -1 for none. Leaves what went through that opening in `passed`. Returns the steps that it took.
 */
fn run_gas(me: i32, own: Laid, of_pipe: i32, hole: Hole, round: i32, seconds: f32, passed: ptr<function, vec3f>) -> u32 {
  let is_slice = me < SLICES;
  let q = me - own.first;
  var left = seconds;
  var count = 0u;
  var sums = vec3f(0.0);
  loop {
    // ---- What the gas is like, and how long the step may be ----
    var most = 0.0;
    if (is_slice) {
      let now = pipes[of_pipe].now;
      let whole = pipes[of_pipe].long;
      if (q == 0) {
        pipes[of_pipe].near_end = 0.0;
        pipes[of_pipe].far_end = 0.0;
        pipes[of_pipe].near_jet = 0.0;
        pipes[of_pipe].far_jet = 0.0;
      }
      if (q < now) {
        let long = select(own.slice, whole - f32(now - 1) * own.slice, q == now - 1);
        let room = own.area * long;
        let h = held[me];
        let speed = h.y / h.x;
        let sound = take(me, h.x / room, speed, (h.z - 0.5 * h.y * speed) / room, room);
        held[me].w = 0.0;
        most = select(0.0, (abs(speed) + sound) / long, now > 1);
      }
    }
    atomicMax(&fastest, bitcast<u32>(most));
    if (workgroupUniformLoad(&more) == 0u) { break; }
    let parts = clamp(ceil(left * bitcast<f32>(atomicLoad(&fastest)) / 0.9), 1.0, 200.0);
    let dt = left / parts;
    left -= dt;
    count++;
    workgroupBarrier();
    for (var l = 0; l < LEVELS; l++) {
      if (l == round) { sums += pass_through(hole, dt); }
      workgroupBarrier();
    }
    // ---- Half a step ----
    var near = vec4f(0.0);
    var p = Moving();
    var here = false;
    if (is_slice) {
      p = pipes[of_pipe];
      here = q < p.now;
    }
    if (here) {
      let g = gas[me];
      let fed = held[me].w;
      let stiff = far[me].w;
      let before = gas[max(me - 1, 0)].xyz;
      let after = gas[min(me + 1, SLICES - 1)].xyz;
      let inside = q > 0 && q < p.now - 1;
      var slope = vec3f(
        select(0.0, gentler(g.x - before.x, after.x - g.x), inside), 0.0,
        select(0.0, gentler(g.z - before.z, after.z - g.z), inside));
      // Gas fed in from the side runs off both ways: its speed changes by all of that within the slice.
      let steep = select(1.0, 2.0, fed != 0.0);
      slope.y = gentler(
        steep * select(2.0 * (g.y - p.near_end / own.area), g.y - before.y, q > 0),
        steep * select(2.0 * (p.speed - p.far_end / own.area - g.y), after.y - g.y, q < p.now - 1));
      let half = 0.5 * dt * own.area / g.w;
      let widens = slope.y - fed / own.area;
      var on = g.xyz - half * vec3f(
        g.y * slope.x + g.x * widens,
        g.y * slope.y + slope.z / g.x,
        g.y * slope.z + stiff * g.z * widens);
      // The gas of a chamber stands still under one pressure.
      if (p.now == 1 || on.x <= abs(slope.x) || on.z <= abs(slope.z)) {
        slope = vec3f(0.0);
        on = g.xyz;
      }
      near = vec4f(on - 0.5 * slope, stiff);
      far[me] = vec4f(on + 0.5 * slope, stiff);
    }
    if (me == 0) { atomicStore(&fastest, 0u); }
    workgroupBarrier();
    // ---- What crosses each slice's near side ----
    if (here) {
      var flux = vec3f(0.0);
      if (q > 0) {
        flux = between(far[me - 1], near);
      } else if (p.now > 1) {
        // At an end the gas goes as fast as the openings there take it, and pushes with the wave that this makes.
        flux.y = wall_pressure(near.x, near.z, p.near_end / own.area - near.y, near.w) + p.near_jet / own.area;
      }
      gas[me] = vec4f(flux, 0.0);
    }
    workgroupBarrier();
    if (here) {
      let over = own.area * dt;
      let h = held[me];
      var gets = gas[me].xyz;
      if (q < p.now - 1) {
        gets -= gas[me + 1].xyz;
      } else {
        let f = far[me];
        var push = f.z;
        if (p.now > 1) {
          push = wall_pressure(f.x, f.z, f.y - p.speed + p.far_end / own.area, f.w);
          gets.y -= push - p.far_jet / own.area;
        }
        gets.z -= push * p.speed;
        p.long += p.speed * dt;
        pipes[of_pipe].work = p.work + push * p.speed * over;
        pipes[of_pipe].push = p.push + push * dt / seconds;
        pipes[of_pipe].long = p.long;
      }
      held[me] = vec4f(h.xyz + over * gets, 0.0);
    }
    workgroupBarrier();
    // ---- The last slice splits where the piston has left it too much room, or joins the one before ----
    if (here && q == p.now - 1 && p.speed != 0.0) {
      let next = clamp(max(1, i32(floor(p.long / own.slice + 1e-5))), p.now - 1, p.now + 1);
      let h = held[me];
      if (next > p.now) {
        let keeps = own.slice / (p.long - f32(p.now - 1) * own.slice);
        held[me + 1] = h * (1.0 - keeps);
        held[me] = h * keeps;
      } else if (next < p.now) {
        held[me - 1] += h;
        held[me] = vec4f(0.0);
      }
      pipes[of_pipe].now = next;
      if (next == 1) { held[own.first].y = 0.0; }
    }
    if (me == 0) { more = select(1u, 0u, parts == 1.0); }
    workgroupBarrier();
  }
  if (round >= 0) { went[hole.own] = sums.x; }
  *passed = sums;
  return count;
}
