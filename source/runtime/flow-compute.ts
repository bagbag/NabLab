/// <reference path="../wgsl.d.ts" />
import { nativeInfluenceWgsl } from '../fields/native-influence-wgsl';
import vectorVelocityWgsl from '../fields/vector-field.wgsl?raw';

/** Exact accepted Flow compute library; append after native-influence and vector-velocity libraries. */
export const flowComputeKernels = /* wgsl */ `
struct FlowParameters {
  kernel: u32, strength: f32, scale: f32, velocitySeed: u32,
  tracerCount: u32, tracerSeed: u32, lifetime: f32, boundary: u32,
  samples: u32, serial: u32, dt: f32, firstSubstep: u32,
  frameX: f32, frameY: f32, frameSize: f32, frameRotation: f32,
}
@group(0) @binding(0) var<uniform> flow: FlowParameters;
@group(0) @binding(1) var<storage, read> flowPrevious: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> flowNext: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> flowVelocity: array<vec2<f32>>;

fn flow_random(h: ptr<function, u32>) -> f32 {
  *h += 0x6d2b79f5u;
  var t = *h;
  t = (t^(t>>15u))*(t|1u);
  t ^= t+(t^(t>>7u))*(t|61u);
  return f32(t^(t>>14u))/4294967296.0;
}
fn flow_spawn(id: u32, stagger: bool) -> vec4<f32> {
  var h = fv_hash(flow.tracerSeed ^ (id*0x9e3779b9u) ^ (flow.serial*0x85ebca6bu));
  let x = flow_random(&h);
  let y = flow_random(&h);
  let age = flow_random(&h);
  return vec4<f32>(x,y,select(0.0,age*flow.lifetime,stagger),2.0);
}
// Comparisons also reject NaN; bounded inequalities reject infinities.
fn flow_inside(p: vec2<f32>) -> bool { return all(p >= vec2<f32>(0.0)) && all(p <= vec2<f32>(1.0)); }
fn flow_finite(p: vec2<f32>) -> bool { return all(abs(p) <= vec2<f32>(3.402823466e+38)); }
fn flow_world_velocity(world: vec2<f32>) -> vec2<f32> {
  let c = cos(flow.frameRotation); let s = sin(flow.frameRotation);
  let d = world-vec2<f32>(flow.frameX,flow.frameY);
  let local = vec2<f32>(c*d.x+s*d.y,-s*d.x+c*d.y)/flow.frameSize+vec2<f32>(0.5);
  let u = fv_velocity(local,flow.kernel,flow.strength,flow.scale,flow.velocitySeed);
  return flow.frameSize*vec2<f32>(c*u.x-s*u.y,s*u.x+c*u.y);
}
fn flow_rk4(p: vec2<f32>) -> vec2<f32> {
  let a = flow_world_velocity(p);
  let b = flow_world_velocity(p+a*flow.dt*0.5);
  let c = flow_world_velocity(p+b*flow.dt*0.5);
  let d = flow_world_velocity(p+c*flow.dt);
  return p+flow.dt*(a+2.0*b+2.0*c+d)/6.0;
}

@compute @workgroup_size(64)
fn flow_observe(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let id = invocation.x;
  if (id >= flow.samples*flow.samples) { return; }
  let world = vec2<f32>(f32(id%flow.samples),f32(id/flow.samples))/f32(flow.samples-1u);
  flowVelocity[id] = flow_world_velocity(world);
}
@compute @workgroup_size(64)
fn flow_reset(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let id = invocation.x;
  if (id >= flow.tracerCount) { return; }
  flowNext[id] = flow_spawn(id,true);
}
@compute @workgroup_size(64)
fn flow_integrate(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let id = invocation.x;
  if (id >= flow.tracerCount) { return; }
  let old = flowPrevious[id];
  let age = old.z+flow.dt;
  if (age >= flow.lifetime || !flow_inside(old.xy)) { flowNext[id] = flow_spawn(id,false); return; }
  let carriedBreak = select(u32(old.w)&2u,0u,flow.firstSubstep != 0u);
  if ((u32(old.w)&1u) != 0u) { flowNext[id] = vec4<f32>(old.xy,age,f32(1u|carriedBreak)); return; }
  var p = flow_rk4(old.xy);
  var flags = carriedBreak;
  if (!flow_finite(p)) { flowNext[id] = flow_spawn(id,false); return; }
  if (!flow_inside(p)) {
    if (flow.boundary == 0u) { flowNext[id] = flow_spawn(id,false); return; }
    if (flow.boundary == 1u) { p = fract(p); flags = 2u; }
    else { p = clamp(p,vec2<f32>(0.0),vec2<f32>(1.0)); flags = 1u|carriedBreak; }
  }
  flowNext[id] = vec4<f32>(p,age,f32(flags));
}
`;

/** Complete source library for callers that later supply buffers, dispatches and resource lifetime. */
export const flowComputeWgsl = `${nativeInfluenceWgsl}\n${vectorVelocityWgsl}\n${flowComputeKernels}`;
