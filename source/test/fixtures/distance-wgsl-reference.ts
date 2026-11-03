export type Point = readonly [number, number];

export const distanceReference = {
  circle([x, y]: Point, radius: number) {
    return Math.hypot(x, y) - radius;
  },
  box([x, y]: Point, [halfX, halfY]: Point) {
    const qx = Math.abs(x) - halfX,
      qy = Math.abs(y) - halfY;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
  },
  capsule([x, y]: Point, [ax, ay]: Point, [bx, by]: Point, radius: number) {
    const dx = bx - ax,
      dy = by - ay,
      squaredLength = dx * dx + dy * dy,
      along =
        squaredLength === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / squaredLength));
    return Math.hypot(x - ax - along * dx, y - ay - along * dy) - radius;
  },
  smoothUnion(a: number, b: number, width: number) {
    if (width === 0) {
      return Math.min(a, b);
    }
    const h = Math.max(width - Math.abs(a - b), 0) / width;
    return Math.min(a, b) - (width * h * h * h) / 6;
  },
  smoothIntersection(a: number, b: number, width: number) {
    return -this.smoothUnion(-a, -b, width);
  },
  smoothSubtraction(a: number, b: number, width: number) {
    return -this.smoothUnion(-a, b, width);
  },
  warpPoint([x, y]: Point, [dx, dy]: Point, strength: number): Point {
    return [x + strength * dx, y + strength * dy];
  },
  heightGradient(
    [left, right, top, bottom]: readonly [number, number, number, number],
    [spanX, spanY]: Point,
  ): Point {
    return [(right - left) / spanX, (bottom - top) / spanY];
  },
  heightNormal([x, y]: Point, heightStrength: number) {
    const nx = -heightStrength * x,
      ny = -heightStrength * y,
      length = Math.hypot(nx, ny, 1);
    return [nx / length, ny / length, 1 / length] as const;
  },
  compassLight(azimuthDegrees: number, elevationDegrees: number) {
    const azimuth = (azimuthDegrees * Math.PI) / 180,
      elevation = (elevationDegrees * Math.PI) / 180;
    return [
      Math.sin(azimuth) * Math.cos(elevation),
      -Math.cos(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
    ] as const;
  },
  hillshade(
    normal: readonly [number, number, number],
    light: readonly [number, number, number],
    ambient: number,
  ) {
    return (
      ambient +
      (1 - ambient) * Math.max(0, normal[0] * light[0] + normal[1] * light[1] + normal[2] * light[2])
    );
  },
};
