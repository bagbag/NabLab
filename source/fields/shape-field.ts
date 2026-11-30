/** TS twin of shape-field.wgsl: distances positive inside, in local units (position divided by frame size). */
export const shapeKinds = ['circle', 'box', 'capsule'] as const;
export type ShapeKind = (typeof shapeKinds)[number];
export const shapeNames: Readonly<Record<ShapeKind, string>> = {
  circle: 'Circle',
  box: 'Box',
  capsule: 'Capsule',
};
/** In shape-field.wgsl's `profile` order. */
export const blendProfiles = ['cubic', 'circular'] as const;
export type BlendProfile = (typeof blendProfiles)[number];
/** Width in the group's unit, the reach (fx-i878g); 0 is hard. */
export type Blend = Readonly<{ width: number; profile: BlendProfile }>;

/** Which authored offsets preserve this primitive's signed distance in its composed world frame. */
export function shapeOffsetIsExact(shape: ShapeKind, aspect: number, size: number, offset: number): boolean {
  // A circle or capsule can collapse to a point or centre segment and still give exact distance to it.
  return offset >= 0 || (shape !== 'box' && offset >= -size * (shape === 'circle' ? 1 : Math.min(aspect, 1)));
}

function segment(x: number, y: number, ax: number, ay: number, bx: number, by: number, radius: number) {
  const dx = bx - ax,
    dy = by - ay,
    squared = dx * dx + dy * dy,
    along = squared === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / squared));
  return radius - Math.hypot(x - ax - along * dx, y - ay - along * dy);
}

/** Box and capsule fill half-extents (aspect, 1); the capsule is the stadium inscribed in that box. */
export function shapeDistance(shape: ShapeKind, aspect: number, x: number, y: number): number {
  if (shape === 'circle') {
    return 1 - Math.hypot(x, y);
  }
  if (shape === 'box') {
    const qx = Math.abs(x) - aspect,
      qy = Math.abs(y) - 1;
    return -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0));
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
