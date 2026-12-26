import type { CompositionFrame } from '../composition';
import { shapeOutline, type ShapeKind } from '../fields/shape-field';
import { glassIndex, lampWaist, rayBand, sodiumLine, type Glass, type LightColor, type Rgb } from './light';

/** A glass or mirror shape in world units, y down. */
export type LightPiece = Readonly<{
  /** Undefined for a mirror. */
  glass?: Glass;
  shape: ShapeKind;
  aspect: number;
  frame: CompositionFrame;
}>;
/** The lamp of a Light grid as rays: the wave's beam, its brightness falling off sideways and its focus included. */
export type RayLamp = Readonly<{
  frame: CompositionFrame;
  brightness: number;
  focus: number;
  colors: readonly LightColor[];
}>;
/** Floats per strip: left and right edge at its start, then at its end, then linear RGB power, then padding. */
export const lightStripFloats = 12;
export type TracedLight = Readonly<{
  /** Strips of light between two edge rays; brightness at a point is power over the width there. */
  strips: Float32Array<ArrayBuffer>;
  count: number;
}>;

/** Beyond any view: the camera reaches about 2 world units past the table at the widest zoom. */
const farAway = 12;
/** Reflections and passes a ray may make, and the linear brightness below which a branch is too dim to see and ends. */
const maxBounces = 24;
const faintest = 6e-5;
/** The strip a curved face takes in one piece turns its normal by at most this, in radians. */
const maxTurn = 0.03;
/** Strips narrower than this at an edge of glass become a single ray. */
const narrowest = 2e-4;
const maxSplits = 9;
const skin = 1e-7;
type Light = Readonly<{
  rgb: Rgb;
  /** The wavelength of each edge ray, one band apart; undefined while the colours still travel together. */
  nm?: readonly [number, number];
}>;

/** Sine of the refracted angle and the reflected share at a face, for the field across the picture, as the wave has it. */
export function refract(
  sinIn: number,
  from: number,
  to: number,
): { sinOut: number; reflected: number } | null {
  const sinOut = (from / to) * sinIn;
  if (Math.abs(sinOut) >= 1) {
    return null;
  }
  const cosIn = Math.sqrt(1 - sinIn * sinIn),
    cosOut = Math.sqrt(1 - sinOut * sinOut);
  return { sinOut, reflected: ((from * cosIn - to * cosOut) / (from * cosIn + to * cosOut)) ** 2 };
}

/** Every outline piece in world units, as numbers for the inner loop. */
type Face = Readonly<{
  piece: LightPiece;
  arc: boolean;
  /** A line's start and direction, or an arc's centre and radius. */
  x: number;
  y: number;
  dx: number;
  dy: number;
  r: number;
  mid: number;
  half: number;
  /** A line's outward normal; an arc's is radial. */
  nx: number;
  ny: number;
}>;

function worldFaces(pieces: readonly LightPiece[]): Face[] {
  return pieces.flatMap((piece) => {
    const { x, y, size, rotation } = piece.frame,
      c = size * Math.cos(rotation),
      s = size * Math.sin(rotation);
    const at = (px: number, py: number) => [x + c * px - s * py, y + s * px + c * py] as const;
    return shapeOutline(piece.shape, piece.aspect).map((edge): Face => {
      if (edge.kind === 'line') {
        const [ax, ay] = at(edge.ax, edge.ay),
          [bx, by] = at(edge.bx, edge.by),
          dx = bx - ax,
          dy = by - ay,
          length = Math.hypot(dx, dy);
        // Outlines run clockwise on screen, so outward is to the left of the way along.
        return {
          piece,
          arc: false,
          x: ax,
          y: ay,
          dx,
          dy,
          r: 0,
          mid: 0,
          half: 0,
          nx: dy / length,
          ny: -dx / length,
        };
      }
      const [cx, cy] = at(edge.x, edge.y);
      return {
        piece,
        arc: true,
        x: cx,
        y: cy,
        dx: 0,
        dy: 0,
        r: edge.r * size,
        mid: edge.mid + rotation,
        half: edge.half,
        nx: 0,
        ny: 0,
      };
    });
  });
}

/** One edge ray and where it meets a face; reused, since tracing makes tens of thousands. */
type Ray = { x: number; y: number; dx: number; dy: number };
type Hit = { face: number; x: number; y: number; nx: number; ny: number };

/**
 * Follows the lamp's light as strips between pairs of edge rays, so a beam stays one smooth area through any number of
 * faces. A strip splits where its two rays would part ways or meet a curved face.
 */
export function traceLight(pieces: readonly LightPiece[], lamp: RayLamp): TracedLight {
  const faces = worldFaces(pieces);
  const together: Light = {
    rgb: [0, 1, 2].map((channel) =>
      lamp.colors.reduce((sum, { rgb }) => sum + rgb[channel], 0),
    ) as unknown as Rgb,
  };
  let strips = new Float32Array(1024 * lightStripFloats),
    count = 0;

  const meet = ({ x, y, dx, dy }: Ray, hit: Hit): void => {
    let nearest = farAway,
      found = -1;
    for (let i = 0; i < faces.length; i++) {
      const face = faces[i];
      if (!face.arc) {
        const across = dx * face.dy - dy * face.dx;
        if (across === 0) {
          continue;
        }
        const ox = face.x - x,
          oy = face.y - y,
          t = (ox * face.dy - oy * face.dx) / across,
          along = (ox * dy - oy * dx) / across;
        if (t > skin && t < nearest && along >= 0 && along <= 1) {
          nearest = t;
          found = i;
        }
        continue;
      }
      const ox = x - face.x,
        oy = y - face.y,
        b = ox * dx + oy * dy,
        rest = b * b - (ox * ox + oy * oy - face.r * face.r);
      if (rest <= 0) {
        continue;
      }
      const root = Math.sqrt(rest);
      for (let side = -1; side <= 1; side += 2) {
        const t = -b + side * root;
        if (t <= skin || t >= nearest) {
          continue;
        }
        if (face.half < Math.PI) {
          let turn = Math.atan2(oy + t * dy, ox + t * dx) - face.mid;
          turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
          if (Math.abs(turn) > face.half) {
            continue;
          }
        }
        nearest = t;
        found = i;
      }
    }
    hit.face = found;
    hit.x = x + nearest * dx;
    hit.y = y + nearest * dy;
    if (found >= 0) {
      const face = faces[found];
      hit.nx = face.arc ? (hit.x - face.x) / face.r : face.nx;
      hit.ny = face.arc ? (hit.y - face.y) / face.r : face.ny;
    }
  };

  const emit = (a: Ray, b: Ray, endA: Hit, endB: Hit, power: number, rgb: readonly number[]) => {
    if ((count + 1) * lightStripFloats > strips.length) {
      const grown = new Float32Array(strips.length * 2);
      grown.set(strips);
      strips = grown;
    }
    strips.set(
      [a.x, a.y, b.x, b.y, endA.x, endA.y, endB.x, endB.y, rgb[0] * power, rgb[1] * power, rgb[2] * power, 0],
      count++ * lightStripFloats,
    );
  };

  const between = (a: Ray, b: Ray): Ray => {
    const dx = a.dx + b.dx,
      dy = a.dy + b.dy,
      length = Math.hypot(dx, dy);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dx: dx / length, dy: dy / length };
  };
  const reflected = ({ dx, dy }: Ray, { x, y, nx, ny }: Hit): Ray => {
    const into = 2 * (dx * nx + dy * ny);
    return { x, y, dx: dx - into * nx, dy: dy - into * ny };
  };
  /** The ray after a face between two indices, with the reflected share; null when it is totally reflected. */
  const passed = ({ dx, dy }: Ray, { x, y, nx, ny }: Hit, from: number, to: number) => {
    // The tangent is the normal turned a quarter; the ray keeps its side of the normal and its way across.
    const tx = -ny,
      ty = nx,
      across = Math.sign(dx * nx + dy * ny) || 1,
      bent = refract(dx * tx + dy * ty, from, to);
    if (!bent) {
      return null;
    }
    const on = across * Math.sqrt(1 - bent.sinOut * bent.sinOut);
    return {
      ray: { x, y, dx: bent.sinOut * tx + on * nx, dy: bent.sinOut * ty + on * ny },
      reflected: bent.reflected,
    };
  };

  const follow = (
    a: Ray,
    b: Ray,
    power: number,
    /** The beam's linear brightness as white light, before anything narrows it; it decides when to stop. */
    bright: number,
    light: Light,
    bounces: number,
    splits: number,
  ): void => {
    const endA: Hit = { face: -1, x: 0, y: 0, nx: 0, ny: 0 },
      endB: Hit = { ...endA };
    meet(a, endA);
    meet(b, endB);
    const split = () => {
      const middle = between(a, b);
      const { rgb, nm } = light,
        half = nm && (nm[0] + nm[1]) / 2;
      const [near, far]: Light[] = nm
        ? [
            { rgb, nm: [nm[0], half!] },
            { rgb, nm: [half!, nm[1]] },
          ]
        : [light, light];
      follow(a, middle, power / 2, bright, near, bounces, splits + 1);
      follow(middle, b, power / 2, bright, far, bounces, splits + 1);
    };
    const wide = Math.min(
      Math.hypot(endA.x - endB.x, endA.y - endB.y),
      Math.max(Math.hypot(a.x - b.x, a.y - b.y), Math.abs(a.dx * b.dy - a.dy * b.dx)),
    );
    const splittable = splits < maxSplits && wide > narrowest;
    if (endA.face !== endB.face) {
      if (splittable) {
        split();
      } else {
        // Too narrow to split at a corner: the rest goes one way, as a single ray.
        const middle = between(a, b);
        follow(middle, middle, power, bright, light, bounces, maxSplits);
      }
      return;
    }
    if (endA.face < 0) {
      emit(a, b, endA, endB, power, light.rgb);
      return;
    }
    const { glass } = faces[endA.face].piece;
    if (splittable && Math.abs(endA.nx * endB.ny - endA.ny * endB.nx) > maxTurn) {
      split();
      return;
    }
    const seen = bright * Math.max(...light.rgb);
    const bounce = (keep: number) => {
      if (seen * keep >= faintest && bounces < maxBounces) {
        follow(reflected(a, endA), reflected(b, endB), power * keep, bright * keep, light, bounces + 1, 0);
      }
    };
    if (!glass) {
      emit(a, b, endA, endB, power, light.rgb);
      bounce(1);
      return;
    }
    const entering = a.dx * endA.nx + a.dy * endA.ny < 0;
    const pass = (light: Light) => {
      const [indexA, indexB] = (light.nm ?? [sodiumLine, sodiumLine]).map((nm) => glassIndex(glass, nm));
      const through = (ray: Ray, end: Hit, index: number) =>
        entering ? passed(ray, end, 1, index) : passed(ray, end, index, 1);
      return { light, outA: through(a, endA, indexA), outB: through(b, endB, indexB) };
    };
    const exit = pass(light);
    // One edge leaves and the other is held, or a grazing exit fans the strip out: take it in finer steps.
    if (
      splittable &&
      (!exit.outA !== !exit.outB ||
        (exit.outA &&
          exit.outB &&
          exit.outA.ray.dx * exit.outB.ray.dx + exit.outA.ray.dy * exit.outB.ray.dy < 0.995))
    ) {
      split();
      return;
    }
    emit(a, b, endA, endB, power, light.rgb);
    const kept = exit.outA && exit.outB ? (exit.outA.reflected + exit.outB.reflected) / 2 : 1;
    bounce(kept);
    if (kept === 1 || seen * (1 - kept) < faintest || bounces >= maxBounces) {
      return;
    }
    // White light parts into colours at the first face that bends them differently.
    // The edges take the ends of the colour's band the way round that spreads the strip.
    const side =
      Math.sign((b.x - a.x) * a.dy - (b.y - a.y) * a.dx) * Math.sign(a.dx * endA.ny - a.dy * endA.nx);
    const band = (entering ? -side : side) * (rayBand / 2);
    const colors =
      light === together && glass.dispersion > 0
        ? lamp.colors.map(({ rgb, nm }) => pass({ rgb, nm: [nm - band, nm + band] }))
        : [exit];
    for (const { light, outA, outB } of colors) {
      if (outA && outB) {
        follow(outA.ray, outB.ray, power * (1 - kept), bright * (1 - kept), light, bounces + 1, 0);
      }
    }
  };

  const { x, y, size, rotation } = lamp.frame,
    parts = Math.ceil((2 * size) / 0.0035),
    from = (part: number): Ray => {
      // `across` runs from one end of the lamp to the other; the focus tilts the rays towards the middle.
      const across = size * ((2 * part) / parts - 1),
        angle = rotation - Math.atan(lamp.focus * across);
      return {
        x: x - across * Math.sin(rotation),
        y: y + across * Math.cos(rotation),
        dx: Math.cos(angle),
        dy: Math.sin(angle),
      };
    };
  for (let part = 0; part < parts; part++) {
    const off = lampWaist * ((2 * part + 1) / parts - 1),
      bright = lamp.brightness * Math.exp(-2 * off * off);
    follow(from(part), from(part + 1), (bright * 2 * size) / parts, bright, together, 0, 0);
  }
  return { strips: strips.subarray(0, count * lightStripFloats), count };
}
