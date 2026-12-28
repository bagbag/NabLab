// Vapour, warmth and the air's rise in a cloud chamber, and the ions and droplets in it (runtime/cloud-chamber-grid.ts,
// which writes the constants above). Lengths in cm, masses in g, seconds, °C over the level's own at rest; z is up from
// the floor. test/cloud-chamber-reference.ts does the same step for step.
struct Step { index: u32, dt: f32, time: f32, pad: f32, }
struct Level { full: f32, slope: f32, on_ions: f32, in_air: f32, rest: f32, kelvin: f32, pad: vec2f, }
struct Drop { place: vec3f, radius: f32, weight: f32, reach: f32, cell: u32, rain: f32, } // radius: 0 a bare ion, below 0 a free slot; rain: 1 for one that no particle left
@group(0) @binding(0) var<uniform> now: Step;
@group(0) @binding(1) var<uniform> levels: array<Level, NZ>;
@group(0) @binding(2) var<storage, read_write> air: array<vec4f>; // vapour, warmth, rise
@group(0) @binding(3) var<storage, read_write> next: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> drops: array<Drop>;
// Per cell what its droplets take up and what they weigh, in whole units, so that all can add to it at once.
@group(0) @binding(5) var<storage, read_write> sums: array<atomic<u32>>;
// Per cell how far the lines of droplets thin the vapour out, and the saturation they were fed at. The levels' mean
// rise stands behind.
@group(0) @binding(6) var<storage, read_write> fed: array<vec2f>;

const PI = 3.14159265;
const CELL = SIZE / vec3f(f32(NX), f32(NY), f32(NZ));
const VOLUME = CELL.x * CELL.y * CELL.z;
const LAYER = NX * NY;
const COUNT = LAYER * NZ;
const UPTAKE_UNITS = 4096.0;
const LOAD_UNITS = 1.1e12;

// pcg3d, Jarzynski and Olano, JCGT 9(3), 2020. Open at 0, so that a logarithm can take it.
fn draw(i: u32, salt: u32) -> vec3f {
  var v = vec3u(i, now.index, salt) * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return (vec3f(v >> vec3u(8u)) + 0.5) / 16777216.0;
}
fn normals(i: u32, salt: u32) -> vec3f {
  let a = draw(i, salt);
  let b = draw(i, salt + 1u);
  return sqrt(-2.0 * log(a)) * cos(2.0 * PI * b);
}
fn saturated(i: u32, warmth: f32) -> f32 {
  let level = levels[i / LAYER];
  return level.full * exp(level.slope * warmth);
}
/** As much air rises on a level as comes down on it, and none so fast that a step would carry it a cell far. */
fn rise(i: u32) -> f32 {
  return clamp(air[i].z - fed[COUNT + i / LAYER].x, -MOST_RISE, MOST_RISE);
}

/** Each ion and droplet picks a random one of the cells around it, by nearness: smooth over time. */
@compute @workgroup_size(64)
fn chamber_feed(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&drops)) { return; }
  var d = drops[id.x];
  if (d.radius < 0.0) { return; }
  let at = vec3i(floor(d.place / CELL + draw(id.x, 0u) - 0.5));
  let c = vec3u(clamp(at, vec3i(0), vec3i(i32(NX), i32(NY), i32(NZ)) - 1));
  d.cell = c.z * LAYER + c.y * NX + c.x;
  let vapour = air[d.cell].x;
  let most = saturated(d.cell, air[d.cell].y);
  if (d.radius == 0.0) {
    d.reach = 0.0;
    if (vapour > levels[c.z].on_ions * most) {
      d.radius = SEED;
    } else if (draw(id.x, 1u).x < now.dt / ION_LIFE) {
      d.radius = -1.0;
    } else {
      d.place += sqrt(2.0 * ION_DIFFUSION * now.dt) * normals(id.x, 2u);
    }
    drops[id.x] = d;
    return;
  }
  // The radius halfway through the step: its square grows evenly.
  d.reach = sqrt(max(0.0, d.radius * d.radius + DIFFUSION * now.dt * (vapour - most) / DENSITY));
  drops[id.x] = d;
  let takes = d.weight * 4.0 * PI * d.reach * DIFFUSION / VOLUME;
  let weighs = d.weight * 4.0 / 3.0 * PI * d.radius * d.radius * d.radius * DENSITY / VOLUME;
  atomicAdd(&sums[2u * d.cell], u32(takes * UPTAKE_UNITS + 0.5));
  atomicAdd(&sums[2u * d.cell + 1u], u32(weighs * LOAD_UNITS + 0.5));
}

/** What the droplets take, never below saturation, and the warmth it sets free. */
@compute @workgroup_size(64)
fn chamber_take(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= COUNT) { return; }
  let had = air[i].x;
  let most = saturated(i, air[i].y);
  let wanted = f32(atomicLoad(&sums[2u * i])) / UPTAKE_UNITS;
  let thin = 1.0 / (1.0 + wanted / LINE_FLOW);
  let took = wanted * thin * now.dt;
  // Too much even for clean air turns to mist by itself.
  let vapour = min((had + took * most) / (1.0 + took), levels[i / LAYER].in_air * most);
  fed[i] = vec2f(thin, most);
  air[i].x = vapour;
  air[i].y += (had - vapour) * WARMS;
}

var<workgroup> rows: array<f32, NY>;
/** The mean rise of a level, one level a group. */
@compute @workgroup_size(NY)
fn chamber_level(@builtin(workgroup_id) level: vec3u, @builtin(local_invocation_index) row: u32) {
  var sum = 0.0;
  for (var x = 0u; x < NX; x++) { sum += air[level.x * LAYER + row * NX + x].z; }
  rows[row] = sum;
  workgroupBarrier();
  if (row == 0u) {
    var all = 0.0;
    for (var y = 0u; y < NY; y++) { all += rows[y]; }
    fed[COUNT + level.x] = vec2f(all / f32(LAYER), 0.0);
  }
}

fn drift(at: vec3f) -> vec2f {
  var v = vec2f(0.0);
  for (var n = 0; n < SWIRLS; n++) {
    let s = swirls[n];
    v += s.w * sin(dot(s.xy, at.xy) + 1.3 * at.z + s.z * now.time + 9.0 * s.x) * vec2f(s.y, -s.x) / length(s.xy);
  }
  return v;
}
/** Droplets grow by what they took, sink as Stokes says and go with the air. */
@compute @workgroup_size(64)
fn chamber_grow(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&drops)) { return; }
  var d = drops[id.x];
  if (d.radius <= 0.0) { return; }
  let r = d.radius;
  let cube = r * r * r + 3.0 * fed[d.cell].x * d.reach * DIFFUSION * now.dt * (air[d.cell].x - fed[d.cell].y) / DENSITY;
  let wander = sqrt(2.0 * SWIRL * now.dt) * normals(id.x, 4u).xy;
  d.place += vec3f(now.dt * drift(d.place) + wander,
    now.dt * (rise(d.cell) - 2.0 * DENSITY * GRAVITY * r * r / (9.0 * VISCOSITY)));
  d.radius = select(-1.0, pow(max(cube, 1e-30), 1.0 / 3.0), cube > SEED * SEED * SEED / 8.0 && d.place.z > 0.0);
  drops[id.x] = d;
}

/** Vapour, warmth and rise even out; what rises or sinks takes warmth and vapour along. */
@compute @workgroup_size(64)
fn chamber_spread(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= COUNT) { return; }
  let x = i % NX;
  let y = (i / NX) % NY;
  let k = i / LAYER;
  let c = vec3f(air[i].xy, rise(i));
  let w = select(i, i - 1u, x > 0u);
  let e = select(i, i + 1u, x < NX - 1u);
  let s = select(i, i - NX, y > 0u);
  let n = select(i, i + NX, y < NY - 1u);
  // The floor and the lid hold their vapour and their warmth, and the air sticks to them.
  var below = vec3f(2.0 * FLOOR_VAPOUR - c.x, -c.yz);
  var above = vec3f(2.0 * LID_VAPOUR - c.x, -c.yz);
  if (k > 0u) { below = vec3f(air[i - LAYER].xy, rise(i - LAYER)); }
  if (k < NZ - 1u) { above = vec3f(air[i + LAYER].xy, rise(i + LAYER)); }
  let level = now.dt / (CELL.x * CELL.x) * (vec3f(air[w].xy, rise(w)) + vec3f(air[e].xy, rise(e)) - 2.0 * c)
    + now.dt / (CELL.y * CELL.y) * (vec3f(air[s].xy, rise(s)) + vec3f(air[n].xy, rise(n)) - 2.0 * c);
  let upright = now.dt / (CELL.z * CELL.z) * (below + above - 2.0 * c);
  var to = c + vec3f(DIFFUSION, HEAT_DIFFUSION, VISCOSITY / AIR_DENSITY) * (level + upright);
  // Taken from the side it comes from, which keeps it between the values around.
  let come = select(above, below, c.z > 0.0).xy;
  to = vec3f(to.xy - abs(c.z) * now.dt / CELL.z * (c.xy - come), to.z);
  to.y -= c.z * now.dt * WARMER_UP;
  // Half the weight: in air that cannot be squeezed the pressure takes the other half off a long level trail. Alcohol
  // vapour is heavier than air.
  let load = f32(atomicLoad(&sums[2u * i + 1u])) / LOAD_UNITS;
  to.z += 0.5 * GRAVITY * now.dt
    * (to.y / levels[k].kelvin + (0.52 * (levels[k].rest - c.x) - load) / AIR_DENSITY);
  next[i] = vec4f(to, 0.0);
}

struct Nodes { offset: u32, across: u32, down: u32, pad: u32, }
@group(1) @binding(0) var<storage, read_write> outputs: array<f32>;
@group(1) @binding(1) var<uniform> nodes: Nodes;
/** The liquid over each node, in µg per cm² of floor. */
@compute @workgroup_size(8, 8)
fn chamber_publish(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= nodes.across || id.y >= nodes.down) { return; }
  let x = id.x * NX / nodes.across;
  let y = id.y * NY / nodes.down;
  var sum = 0.0;
  for (var k = 0u; k < NZ; k++) { sum += f32(atomicLoad(&sums[2u * (k * LAYER + y * NX + x) + 1u])); }
  outputs[nodes.offset + id.y * nodes.across + id.x] = sum / LOAD_UNITS * CELL.z * 1e6;
}
