/** Manual scalar ports of field.ts sourceFormulas; not signed distance fields.
 * GLSL ES 3.00 callers supply highp float AND highp int precision. Inputs are
 * finite local coordinates, nonnegative time, and positive softness (default
 * 0.12 belongs to the caller). Numeric pose/time/softness belong in uniforms.
 * The four nativeWaveInfluenceIds and vortex (nativeWrappedClockInfluenceIds) receive
 * nativeInfluenceWaveTime(sceneTime);
 * other kernels receive sceneTime. Prepare once per frame before Float32 upload.
 * Tests cover ordinary controls, local coordinates through ±32 and outlines.
 * Regression tolerances describe sampled visual behavior, not all finite inputs.
 */
import { nativeInfluenceIds } from './native-influence.ts';
import type { NativeInfluenceId } from './native-influence.ts';
export {
  nativeInfluenceIds,
  nativeWaveInfluenceIds,
  nativeWrappedClockInfluenceIds,
  nativeInfluenceWaveTime,
} from './native-influence.ts';
export type { NativeInfluenceId } from './native-influence.ts';

const logistic = `
float ni_logistic(float d, float softness) {
  return 1.0 / (1.0 + exp(d / softness));
}`;

// Browser/GPU sin/cos approximations measured ~2e-4 error; narrow outlines
// amplify that error. Reduce to [-pi/2,pi/2] then evaluate Taylor polynomials
// (sin degree 13, cos degree 12). The first omitted terms are <7e-9 there.
const trigonometry = `
vec2 ni_sincos(float angle) {
  const float pi=3.141592653589793, tau=6.283185307179586;
  float x=angle-round(angle/tau)*tau, signCos=1.0;
  if (x>pi/2.0) { x=pi-x; signCos=-1.0; }
  else if (x< -pi/2.0) { x=-pi-x; signCos=-1.0; }
  float q=x*x;
  float s=x*(1.0+q*(-1.0/6.0+q*(1.0/120.0+q*(-1.0/5040.0+q*(1.0/362880.0+q*(-1.0/39916800.0+q/6227020800.0))))));
  float c=1.0+q*(-1.0/2.0+q*(1.0/24.0+q*(-1.0/720.0+q*(1.0/40320.0+q*(-1.0/3628800.0+q/479001600.0)))));
  return vec2(s,signCos*c);
}
float ni_sin(float angle) { return ni_sincos(angle).x; }
float ni_cos(float angle) { return ni_sincos(angle).y; }
`;

// Unsigned overflow is intentional: it matches Math.imul and >>> in the owner.
// Convert the magnitude before negating as uint; signed float->int conversion
// would lose the upper half of the owner's 32-bit lattice.
const noise = `
float ni_fade(float v) { return v*v*v*(10.0 + v*(6.0*v - 15.0)); }
uint ni_lattice(float v) {
  uint magnitude = uint(mod(abs(v), 4294967296.0));
  return v < 0.0 ? 0u - magnitude : magnitude;
}
vec3 ni_gradient(uvec3 cell) {
  uint h = cell.x*0x1f123bb5u ^ cell.y*0x5f356495u ^ cell.z*0x6c8e9cf5u;
  h = (h ^ (h >> 16u))*0x45d9f3bu;
  h = h ^ (h >> 16u);
  uint axis = h % 3u;
  float a = (h & 1u) != 0u ? -1.0 : 1.0;
  float b = (h & 2u) != 0u ? -1.0 : 1.0;
  return axis == 0u ? vec3(0.0,a,b) : axis == 1u ? vec3(a,0.0,b) : vec3(a,b,0.0);
}
float ni_noiseCell(vec3 p) {
  vec3 cell = floor(p), f = p-cell;
  uvec3 lattice = uvec3(ni_lattice(cell.x),ni_lattice(cell.y),ni_lattice(cell.z));
  float u = ni_fade(f.x), v = ni_fade(f.y), w = ni_fade(f.z);
  float sum = 0.0;
  for (int y=0; y<2; ++y) for (int x=0; x<2; ++x) {
    vec3 offset = vec3(float(x),float(y),0.0);
    uvec3 cornerCell = lattice+uvec3(uint(x),uint(y),0u);
    vec3 a = ni_gradient(cornerCell), b = ni_gradient(cornerCell+uvec3(0u,0u,1u));
    vec2 xy = a.xy*(1.0-w)+b.xy*w;
    float z = a.z*f.z*(1.0-w)+b.z*(f.z-1.0)*w;
    float corner = dot(xy,f.xy-offset.xy)+z;
    sum += corner*(x == 0 ? 1.0-u : u)*(y == 0 ? 1.0-v : v);
  }
  return sum;
}
float ni_coherent(vec2 p, float t, int octaves) {
  vec3 q = vec3(p,t*0.2);
  // JS remainder keeps the dividend sign; GLSL mod alone does not.
  q = sign(q)*mod(abs(q),4294967296.0);
  float sum = 0.0, amplitude = 1.0, normalization = 0.0;
  for (int octave=0; octave<octaves; ++octave) {
    sum += amplitude*ni_noiseCell(q);
    normalization += amplitude;
    q *= 2.0; amplitude *= 0.5;
  }
  return 0.5+sum/(4.0*normalization);
}`;

const bodies: Record<NativeInfluenceId, string> = {
  blob: 'return exp(-dot(p,p));',
  ellipse: 'return exp(-(4.0*p.x*p.x+p.y*p.y));',
  ring: 'float d=length(p)-1.0; return exp(-8.0*d*d);',
  square: 'vec2 q=p*p; return exp(-dot(q,q));',
  diamond: 'float d=abs(p.x)+abs(p.y); return exp(-d*d);',
  ripple:
    'float envelope=exp(-dot(p,p)/2.0); return envelope == 0.0 ? 0.0 : envelope*(1.0+ni_cos(8.0*length(p)))/2.0;',
  cone: 'return ni_logistic(length(p)-0.5,softness);',
  heart: `float scale=max(1.0,max(abs(p.x),abs(p.y)));
    vec2 n=vec2(p.x,-p.y)/scale; float inverse=1.0/scale;
    float root=pow(abs(p.x),1.0/3.0);
    float cusp=root*root/scale;
    float residual=dot(n,n)-inverse*inverse-cusp*n.y;
    return ni_logistic(residual/(length(n)+inverse)*scale,softness);`,
  bat: `const vec2 outline[28] = vec2[28](
    vec2(0,-0.3),vec2(0.16,-0.65),vec2(0.24,-0.22),vec2(0.45,-0.22),
    vec2(0.75,-0.45),vec2(1.1,-0.5),vec2(1.5,-0.3),vec2(1.2,0),
    vec2(1.03,-0.05),vec2(0.96,0.18),vec2(0.75,0.03),vec2(0.62,0.34),
    vec2(0.4,0.16),vec2(0.2,0.45),vec2(0,0.72),vec2(-0.2,0.45),
    vec2(-0.4,0.16),vec2(-0.62,0.34),vec2(-0.75,0.03),vec2(-0.96,0.18),
    vec2(-1.03,-0.05),vec2(-1.2,0),vec2(-1.5,-0.3),vec2(-1.1,-0.5),
    vec2(-0.75,-0.45),vec2(-0.45,-0.22),vec2(-0.24,-0.22),vec2(-0.16,-0.65));
    bool inside=false; float squared=uintBitsToFloat(0x7f800000u);
    for (int i=0; i<28; ++i) {
      vec2 a=outline[(i+27)%28], b=outline[i], d=b-a;
      float projection=clamp(dot(p-a,d)/dot(d,d),0.0,1.0);
      vec2 delta=p-a-projection*d;
      squared=min(squared,dot(delta,delta));
      if ((a.y>p.y)!=(b.y>p.y) && p.x<a.x+(p.y-a.y)*d.x/d.y) inside=!inside;
    }
    float distance=sqrt(squared);
    return ni_logistic(inside ? -distance : distance,softness);`,
  star: `const float pi=3.141592653589793;
    float step=pi/5.0;
    float theta=(p.x==0.0 && p.y==0.0) ? 0.0 : atan(p.y,p.x);
    float angle=mod(theta+pi/2.0+2.0*pi,2.0*pi);
    float sector=floor(angle/step), local=angle-sector*step;
    float from=mod(sector,2.0)==0.0 ? 1.2 : 0.5;
    float to=mod(sector,2.0)==0.0 ? 0.5 : 1.2;
    float boundary=from*to*ni_sin(step)/(to*ni_sin(step-local)+from*ni_sin(local));
    return ni_logistic(length(p)-boundary,softness);`,
  flower: `float angle=(p.x==0.0 && p.y==0.0) ? 0.0 : atan(p.y,p.x);
    float boundary=0.95+0.25*ni_cos(6.0*angle);
    return ni_logistic(length(p)-boundary,softness);`,
  noise: 'return ni_coherent(p,t,1);',
  fractal: 'return ni_coherent(p,t,3);',
  wave: 'return 0.5+0.5*ni_sin(6.0*p.x-t);',
  radialWave: 'return 0.5+0.5*ni_sin(6.0*length(p)-t);',
  reverseWave: 'return 0.5+0.5*ni_sin(-6.0*p.x-t);',
  verticalWave: 'return 0.5+0.5*ni_sin(6.0*p.y-t);',
  sink: 'return 1.0/(1.0+dot(p,p)/0.12);',
  vortex: `float envelope=exp(-dot(p,p));
    if (envelope==0.0) return 0.0;
    float angle=(p.x==0.0 && p.y==0.0) ? 0.0 : atan(p.y,p.x);
    return envelope*(0.35+0.65*ni_cos(3.0*angle+6.0*length(p)-t));`,
  wall: `vec2 d=vec2(p.x-clamp(p.x,-2.2,2.2),p.y);
    return exp(-dot(d,d)/0.1225);`,
  noiseBlob: `float envelope=exp(-dot(p,p));
    return envelope==0.0 ? 0.0 : envelope*(0.2+0.8*ni_coherent(3.0*p,t,2));`,
};
const softened = new Set<NativeInfluenceId>(['cone', 'heart', 'bat', 'star', 'flower']);
const trigonometric = new Set<NativeInfluenceId>([
  'ripple',
  'star',
  'flower',
  'wave',
  'radialWave',
  'reverseWave',
  'verticalWave',
  'vortex',
]);

function assertNative(id: NativeInfluenceId): void {
  if (!Object.hasOwn(bodies, id)) {
    throw new Error(`Unknown native influence: ${String(id)}`);
  }
}

/** One library per shader; deterministic order, including shared helpers once. */
export function nativeInfluenceLibrary(usedIds: Iterable<NativeInfluenceId>): string {
  const used = new Set(usedIds);
  for (const id of used) {
    assertNative(id);
  }
  const parts: string[] = [];
  if ([...used].some((id) => softened.has(id))) {
    parts.push(logistic);
  }
  if ([...used].some((id) => trigonometric.has(id))) {
    parts.push(trigonometry);
  }
  if (used.has('noise') || used.has('fractal') || used.has('noiseBlob')) {
    parts.push(noise);
  }
  for (const id of nativeInfluenceIds) {
    if (used.has(id)) {
      parts.push(`float ni_${id}(vec2 p, float t, float softness) {\n${bodies[id]}\n}`);
    }
  }
  return parts.join('\n');
}

/** Compiler-owned identifiers only; choose the prepared waveTime for wave IDs. */
export function nativeInfluenceExpression(
  id: NativeInfluenceId,
  localIdentifier: string,
  timeIdentifier: string,
  softnessIdentifier: string,
): string {
  assertNative(id);
  for (const identifier of [localIdentifier, timeIdentifier, softnessIdentifier]) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) {
      throw new Error('Expected a compiler-owned GLSL identifier');
    }
  }
  return `ni_${id}(${localIdentifier}, ${timeIdentifier}, ${softnessIdentifier})`;
}
