/** Prescribed velocity, not scalar influence, displacement or a fluid solver.
 * World [0,1]^2 is x-right/y-down; components are normalized world units/scene second.
 * Kernels use isotropic local coordinates x=(world.x-.5)*2, y=(.5-world.y)*2.
 * Strength is local-coordinate units/second; world velocity is (local vx/2,-local vy/2).
 * Kernels extend analytically outside the rectangle. The observed lattice includes both endpoints;
 * gather returns exact lattice samples, not reconstructed or normalized directions.
 */
export const vectorVelocityKernels = [
  'uniform',
  'vortex',
  'dipole',
  'curl',
  'point-vortex',
  'doublet',
] as const;
export type VectorVelocityKernel = (typeof vectorVelocityKernels)[number];
export type VectorVelocityStrengthRange = Readonly<{ min: number; max: number }>;
const unsignedStrength: VectorVelocityStrengthRange = { min: 0, max: 3 };
const signedStrength: VectorVelocityStrengthRange = { min: -3, max: 3 };
/** The prescribed family owns which direction its strength can take. */
export function vectorVelocityStrengthRange(kernel: VectorVelocityKernel): VectorVelocityStrengthRange {
  return kernel === 'point-vortex' ? signedStrength : unsignedStrength;
}
export type VectorVelocityDefinition = Readonly<{
  kind: 'velocity';
  kernel: VectorVelocityKernel;
  strength: number;
  scale: number;
  seed: number;
}>;
export function validateVectorVelocity(definition: VectorVelocityDefinition): void {
  if (!definition || definition.kind !== 'velocity' || !vectorVelocityKernels.includes(definition.kernel)) {
    throw Error('Unknown prescribed vector velocity');
  }
  const { min, max } = vectorVelocityStrengthRange(definition.kernel);
  if (!Number.isFinite(definition.strength) || definition.strength < min || definition.strength > max) {
    throw Error(`Velocity strength must be ${min}–${max}`);
  }
  if (!Number.isFinite(definition.scale) || definition.scale < 0.25 || definition.scale > 2.5) {
    throw Error('Velocity scale must be .25–2.5');
  }
  if (!Number.isInteger(definition.seed) || definition.seed < 0 || definition.seed > 0xffffffff) {
    throw Error('Velocity seed must be an unsigned 32-bit integer');
  }
}
