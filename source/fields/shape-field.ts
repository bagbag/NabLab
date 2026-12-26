/** TS twin of shape-field.wgsl: distances positive inside, in local units (position divided by frame size). */
export const shapeKinds = ['circle', 'box', 'capsule', 'triangle', 'lens'] as const;
export type ShapeKind = (typeof shapeKinds)[number];
export const shapeNames: Readonly<Record<ShapeKind, string>> = {
  circle: 'Circle',
  box: 'Box',
  capsule: 'Capsule',
  triangle: 'Triangle',
  lens: 'Lens',
};
/** In shape-field.wgsl's `profile` order. */
export const blendProfiles = ['cubic', 'circular'] as const;
export type BlendProfile = (typeof blendProfiles)[number];
/** Width in the group's unit, the reach (fx-i878g); 0 is hard. */
export type Blend = Readonly<{ width: number; profile: BlendProfile }>;

/** Which authored offsets preserve this primitive's signed distance in its composed world frame. */
export function shapeOffsetIsExact(shape: ShapeKind, aspect: number, size: number, offset: number): boolean {
  // A circle or capsule can collapse to a point or centre segment and still give exact distance to it.
  return (
    offset >= 0 ||
    (shape === 'circle' && offset >= -size) ||
    (shape === 'capsule' && offset >= -size * Math.min(aspect, 1))
  );
}

/** Shapes whose inward and outward offsets the exact Lines renderer can draw. */
export type ExactRingShape = Extract<ShapeKind, 'circle' | 'box' | 'capsule'>;
export const hasExactRings = (shape: ShapeKind): shape is ExactRingShape =>
  shape === 'circle' || shape === 'box' || shape === 'capsule';

function segment(x: number, y: number, ax: number, ay: number, bx: number, by: number, radius: number) {
  const dx = bx - ax,
    dy = by - ay,
    squared = dx * dx + dy * dy,
    along = squared === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / squared));
  return radius - Math.hypot(x - ax - along * dx, y - ay - along * dy);
}

/** The circle a lens face lies on, from its half-chord 1 and its depth at the middle. */
const faceRadius = (depth: number) => (1 + depth * depth) / (2 * depth);

export type OutlinePiece =
  | Readonly<{ kind: 'line'; ax: number; ay: number; bx: number; by: number }>
  /** The part of a circle within `half` radians of angle `mid`. */
  | Readonly<{ kind: 'arc'; x: number; y: number; r: number; mid: number; half: number }>;

/** The outline in local units, y down, going round so that each piece ends where the next begins. */
export function shapeOutline(shape: ShapeKind, aspect: number): OutlinePiece[] {
  const line = (ax: number, ay: number, bx: number, by: number) =>
    ({ kind: 'line', ax, ay, bx, by }) as const;
  const arc = (x: number, y: number, r: number, mid: number, half: number) =>
    ({ kind: 'arc', x, y, r, mid, half }) as const;
  switch (shape) {
    case 'circle':
      return [arc(0, 0, 1, 0, Math.PI)];
    case 'box':
      return [
        line(-aspect, -1, aspect, -1),
        line(aspect, -1, aspect, 1),
        line(aspect, 1, -aspect, 1),
        line(-aspect, 1, -aspect, -1),
      ];
    case 'capsule': {
      if (aspect >= 1) {
        const end = aspect - 1;
        return [
          line(-end, -1, end, -1),
          arc(end, 0, 1, 0, Math.PI / 2),
          line(end, 1, -end, 1),
          arc(-end, 0, 1, Math.PI, Math.PI / 2),
        ];
      }
      const end = 1 - aspect;
      return [
        line(aspect, -end, aspect, end),
        arc(0, end, aspect, Math.PI / 2, Math.PI / 2),
        line(-aspect, end, -aspect, -end),
        arc(0, -end, aspect, -Math.PI / 2, Math.PI / 2),
      ];
    }
    case 'triangle':
      return [line(0, -1, aspect, 1), line(aspect, 1, -aspect, 1), line(-aspect, 1, 0, -1)];
    case 'lens': {
      // The tips are on the longer axis.
      const long = Math.max(aspect, 1),
        thin = Math.min(aspect, 1),
        r = long * faceRadius(thin / long),
        half = Math.asin(Math.min(1, long / r));
      return aspect <= 1
        ? [arc(thin - r, 0, r, 0, half), arc(r - thin, 0, r, Math.PI, half)]
        : [arc(0, r - thin, r, -Math.PI / 2, half), arc(0, thin - r, r, Math.PI / 2, half)];
    }
  }
}

/** Every shape but the circle fills half-extents (aspect, 1); the capsule is the stadium inscribed in that box. */
export function shapeDistance(shape: ShapeKind, aspect: number, x: number, y: number): number {
  if (shape === 'circle') {
    return 1 - Math.hypot(x, y);
  }
  if (shape === 'box') {
    const qx = Math.abs(x) - aspect,
      qy = Math.abs(y) - 1;
    return -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0));
  }
  if (shape === 'triangle') {
    const px = Math.abs(x),
      edge = Math.max(segment(px, y, 0, -1, aspect, 1, 0), segment(px, y, 0, 1, aspect, 1, 0));
    return y < 1 && 2 * px < aspect * (y + 1) ? -edge : edge;
  }
  if (shape === 'lens') {
    const long = Math.max(aspect, 1),
      thin = Math.min(aspect, 1),
      r = long * faceRadius(thin / long),
      [across, along] = aspect <= 1 ? [Math.abs(x), Math.abs(y)] : [Math.abs(y), Math.abs(x)];
    // Past the tip's normal the tip itself is nearest.
    return (along - long) * (r - thin) > across * long
      ? -Math.hypot(across, along - long)
      : r - Math.hypot(across + r - thin, along);
  }
  const radius = Math.min(aspect, 1),
    ex = aspect - radius,
    ey = 1 - radius;
  return segment(x, y, -ex, -ey, ex, ey, radius);
}

export function smoothMin(a: number, b: number, blend: Blend): number {
  const width = blend.width;
  if (width <= 0) {
    return Math.min(a, b);
  }
  const h = Math.max(width - Math.abs(a - b), 0) / width;
  return blend.profile === 'circular'
    ? Math.min(a, b) - width * 0.5 * (1 + h - Math.sqrt(1 - h * (h - 2)))
    : Math.min(a, b) - (width * h ** 3) / 6;
}

export function smoothMax(a: number, b: number, blend: Blend): number {
  return -smoothMin(-a, -b, blend);
}
