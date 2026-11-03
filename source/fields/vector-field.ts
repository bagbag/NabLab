/** Prescribed velocity, not scalar influence, displacement or a fluid solver.
 * World [0,1]^2 is x-right/y-down; components are normalized world units/scene second.
 * Kernels use isotropic local coordinates x=(world.x-.5)*2, y=(.5-world.y)*2.
 * Strength is local-coordinate units/second; world velocity is (local vx/2,-local vy/2).
 * Kernels extend analytically outside the rectangle for RK stages. Tracer boundaries
 * are separate presentation policies. The observed lattice includes both endpoints;
 * gather returns exact lattice samples, not reconstructed or normalized directions.
 */
export const vectorVelocityKernels = ['uniform', 'vortex', 'dipole', 'curl'] as const;
export type VectorVelocityKernel = (typeof vectorVelocityKernels)[number];
export type VectorVelocityDefinition = Readonly<{
  kind: 'velocity';
  kernel: VectorVelocityKernel;
  strength: number;
  scale: number;
  seed: number;
}>;
export const vectorVelocityDomain = Object.freeze({
  min: [0, 0] as const,
  max: [1, 1] as const,
  axes: 'x-right-y-down' as const,
  units: 'normalized-world/scene-second' as const,
});
export function validateVectorVelocity(definition: VectorVelocityDefinition): void {
  if (!definition || definition.kind !== 'velocity' || !vectorVelocityKernels.includes(definition.kernel)) {
    throw Error('Unknown prescribed vector velocity');
  }
  if (!Number.isFinite(definition.strength) || definition.strength < 0 || definition.strength > 3) {
    throw Error('Velocity strength must be 0–3');
  }
  if (!Number.isFinite(definition.scale) || definition.scale < 0.25 || definition.scale > 2.5) {
    throw Error('Velocity scale must be .25–2.5');
  }
  if (!Number.isInteger(definition.seed) || definition.seed < 0 || definition.seed > 0xffffffff) {
    throw Error('Velocity seed must be an unsigned 32-bit integer');
  }
}

/** Compiler-owned library; callers supply highp float/int and these uniforms.
 * This prototype uses seeded quintic VALUE noise and analytic derivatives. Existing
 * scalar native-influence noise is gradient noise, so substituting it changes curl.
 */
export const vectorVelocityGlsl = `
uniform int fv_kernel;
uniform float fv_strength;
uniform float fv_scale;
uniform uint fv_seed;
uint fv_hash(uint h) {
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}
float fv_lattice(ivec2 p) {
  uint h = uint(p.x)*374761393u ^ uint(p.y)*668265263u ^ fv_seed;
  return float(fv_hash(h)) / 4294967295.0 * 2.0 - 1.0;
}
vec2 fv_noiseDerivative(vec2 p) {
  ivec2 cell = ivec2(floor(p));
  vec2 t = p - floor(p);
  vec2 u = t*t*t*(t*(t*6.0-15.0)+10.0);
  vec2 d = 30.0*t*t*(t-1.0)*(t-1.0);
  float a=fv_lattice(cell), b=fv_lattice(cell+ivec2(1,0));
  float c=fv_lattice(cell+ivec2(0,1)), e=fv_lattice(cell+ivec2(1,1));
  return d * vec2((b-a)*(1.0-u.y)+(e-c)*u.y, (c-a)*(1.0-u.x)+(e-b)*u.x);
}
vec2 fv_velocity(vec2 world) {
  vec2 p = vec2((world.x-.5)*2.0, (.5-world.y)*2.0)/fv_scale;
  vec2 v;
  if (fv_kernel==0) v=vec2(fv_strength,0.0);
  else if (fv_kernel==1) v=fv_strength*vec2(-p.y,p.x)/sqrt(dot(p,p)+.04);
  else if (fv_kernel==2) {
    v=vec2(0.0);
    for (int i=0;i<2;i++) {
      float signValue=i==0?1.0:-1.0;
      vec2 q=p-vec2(i==0?-.6:.6,0.0);
      float r=dot(q,q)+.08;
      v+=signValue*q/(r*sqrt(r));
    }
    v*=.15*fv_strength;
  } else {
    vec2 d=fv_noiseDerivative(p*1.5+vec2(7.23,-3.17));
    v=fv_strength*.48*vec2(d.y,-d.x)/fv_scale;
  }
  return vec2(v.x*.5,-v.y*.5);
}
vec2 fv_rk4(vec2 p, float dt) {
  vec2 a=fv_velocity(p), b=fv_velocity(p+a*dt*.5);
  vec2 c=fv_velocity(p+b*dt*.5), d=fv_velocity(p+c*dt);
  return p+dt*(a+2.0*b+2.0*c+d)/6.0;
}
`;
