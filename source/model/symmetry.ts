/**
 * Mirror lines through the scene centre (0.5, 0.5), one vertical. Every source also acts through its images in
 * the dihedral group of those lines (docs/architecture.md#symmetry); the setting belongs to the scene.
 */
export const maxMirrors = 12;
export const symmetryCenter = 0.5;

export type FieldSymmetry = Readonly<{
  /** Number of mirror lines, an integer 1 to 12: 1 Mirror, 2 Quad, 6 Kaleido. */
  mirrors: number;
  /** Same: every twin keeps the sign (insulating mirror). Alternating: each reflection flips it (grounded mirror). */
  twins: 'same' | 'alternating';
}>;

/** One group element: an orthogonal 2x2 matrix [a, b, c, d] (x' = ax + by, y' = cx + dy) and the twin's sign. */
export type MirrorImage = Readonly<{ matrix: readonly [number, number, number, number]; sign: 1 | -1 }>;

export const symmetryTwinNames = { same: 'Same sign', alternating: 'Alternating' } as const;

export function validateFieldSymmetry(symmetry: unknown): asserts symmetry is FieldSymmetry {
  const value = symmetry as Partial<FieldSymmetry> | null;
  if (
    !value ||
    typeof value !== 'object' ||
    !Number.isInteger(value.mirrors) ||
    value.mirrors! < 1 ||
    value.mirrors! > maxMirrors ||
    (value.twins !== 'same' && value.twins !== 'alternating') ||
    Object.keys(value).some((key) => key !== 'mirrors' && key !== 'twins')
  ) {
    throw Error(`Symmetry needs 1 to ${maxMirrors} mirror lines and same or alternating twins`);
  }
}

export function sameSymmetry(a: FieldSymmetry | undefined, b: FieldSymmetry | undefined): boolean {
  return a?.mirrors === b?.mirrors && a?.twins === b?.twins;
}

const exact = (value: number) => (Math.abs(value) < 1e-12 ? 0 : value);

/** Project a world point through a mirror image about the scene centre. */
export function mirrorPoint(
  point: Readonly<{ x: number; y: number }>,
  { matrix: [a, b, c, d] }: MirrorImage,
) {
  const x = point.x - symmetryCenter;
  const y = point.y - symmetryCenter;
  return { x: symmetryCenter + a * x + b * y, y: symmetryCenter + c * x + d * y };
}

/**
 * The 2k elements of k mirror lines: k rotations by 2*pi*j/k, then k reflections across lines at 90 degrees plus
 * j*pi/k. Element 0 is the identity; no symmetry gives the identity alone. Reflections take the sign -1 under
 * Alternating.
 */
export function mirrorImages(symmetry: FieldSymmetry | undefined): readonly MirrorImage[] {
  if (!symmetry) {
    return [{ matrix: [1, 0, 0, 1], sign: 1 }];
  }
  const k = symmetry.mirrors,
    reflected = symmetry.twins === 'alternating' ? -1 : 1;
  const rotations = Array.from({ length: k }, (_, j): MirrorImage => {
    const angle = (2 * Math.PI * j) / k;
    return {
      matrix: [
        exact(Math.cos(angle)),
        exact(-Math.sin(angle)),
        exact(Math.sin(angle)),
        exact(Math.cos(angle)),
      ],
      sign: 1,
    };
  });
  const reflections = Array.from({ length: k }, (_, j): MirrorImage => {
    const angle = Math.PI + (2 * Math.PI * j) / k;
    return {
      matrix: [
        exact(Math.cos(angle)),
        exact(Math.sin(angle)),
        exact(Math.sin(angle)),
        exact(-Math.cos(angle)),
      ],
      sign: reflected,
    };
  });
  return [...rotations, ...reflections];
}
