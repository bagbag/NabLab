import type { CoreShown } from './core-shown';
import { assemblies, fuel, shownAssemblies } from './plant-parts';
import { stateHeights as coreHeights } from './reactor-state';

/** Assemblies and heights as a texture with a dark rim; and the light round them, on a grid of its own (metres). */
export const nearSize = [17, coreHeights + 2, 17] as const;
export const fieldSize = [36, 44, 36] as const;
export const fieldBox = { across: 2.4, low: 1.4, high: 10.4 } as const;
export type CoreLight = Readonly<{
  near: Uint16Array<ArrayBuffer>;
  field: Uint16Array<ArrayBuffer>;
}>;
const float = new Float32Array(1),
  bits = new Uint32Array(float.buffer),
  /** The 16 bits of a small number that is not negative. */
  half = (value: number) => {
    float[0] = value;
    const [word] = bits,
      exponent = ((word >> 23) & 255) - 112;
    return exponent <= 0 ? 0 : exponent > 30 ? 0x7bff : (exponent << 10) | ((word >> 13) & 1023);
  };
/** Light that falls off by e over `reach` along each axis in turn, its whole kept. */
function spread(values: Float32Array, reach: number) {
  const [nx, ny, nz] = fieldSize,
    out = values.slice(),
    line = new Float32Array(Math.max(nx, ny, nz)),
    across = (2 * fieldBox.across) / nx,
    along = (size: number, stride: number, step: number, rows: readonly (readonly [number, number])[]) => {
      const keep = Math.exp(-step / reach),
        whole = (1 - keep) / (1 + keep),
        [[many, one], [more, other]] = rows;
      for (let a = 0; a < many; a++) {
        for (let b = 0; b < more; b++) {
          const start = a * one + b * other;
          let run = 0;
          for (let k = 0, at = start; k < size; k++, at += stride) {
            run = keep * run + out[at];
            line[k] = run;
          }
          run = 0;
          for (let k = size - 1, at = start + k * stride; k >= 0; k--, at -= stride) {
            const own = out[at];
            out[at] = whole * (line[k] + run);
            run = keep * (run + own);
          }
        }
      }
    };
  along(nx, 1, across, [
    [nz, nx * ny],
    [ny, nx],
  ]);
  along(ny, nx, (fieldBox.high - fieldBox.low) / ny, [
    [nz, nx * ny],
    [nx, 1],
  ]);
  along(nz, nx * ny, across, [
    [ny, nx],
    [nx, 1],
  ]);
  return out;
}
/**
 * How bright water shines blue at a box, about 1 at full power. The light comes from fast electrons: of splits now, and of
 * what they left behind, which stays when the rods have fallen. Shares set: 0.7 and 0.3 at full power.
 */
const shines = (power: number, fission: number) => 0.75 * fission + 4.5 * (power - fission);
/** What the shader looks up: `near` holds the blue light, the cladding's °C / 1000, steam and damage; `field` the blue light close by, that far off, heat's light and steam. */
export function coreLight({ power, fission, clad, steam, dry, damage }: CoreShown): CoreLight {
  const [mx, my] = nearSize,
    near = new Uint16Array(4 * mx * my * nearSize[2]),
    [nx, ny, nz] = fieldSize,
    [blue, heat, wet] = [0, 1, 2].map(() => new Float32Array(nx * ny * nz)),
    shown = new Set(shownAssemblies),
    share = (2 * fieldBox.across) / nx,
    rise = (fieldBox.high - fieldBox.low) / ny,
    /** So that it is about 1 in the middle at full power. */
    cells = (0.4 * (fuel.pitch / share) ** 2 * (fuel.to - fuel.from)) / coreHeights / rise;
  assemblies.forEach((one, k) => {
    if (!shown.has(one)) {
      return;
    }
    const i = Math.floor((one.x + fieldBox.across) / share),
      j = Math.floor((one.z + fieldBox.across) / share);
    for (let n = 0; n < coreHeights; n++) {
      const at = k * coreHeights + n,
        to = 4 * (one.i + 1 + mx * (n + 1 + my * (one.j + 1))),
        y = fuel.from + ((n + 0.5) / coreHeights) * (fuel.to - fuel.from),
        cell = i + nx * (Math.floor((y - fieldBox.low) / rise) + ny * j);
      const light = shines(power[at], fission[at]) * (1 - dry[at]);
      near.set([half(light), half(clad[at] / 1000), half(steam[at]), half(damage[at])], to);
      blue[cell] += light * cells;
      heat[cell] += (Math.max(0, Math.min(1400, clad[at]) - 700) / 1000) ** 3 * cells;
      wet[cell] += steam[at] * cells;
    }
  });
  const close = spread(blue, 0.13),
    wide = spread(blue, 0.5),
    red = spread(heat, 0.4),
    fog = spread(wet, 0.3),
    field = new Uint16Array(4 * blue.length);
  for (let k = 0; k < blue.length; k++) {
    field.set([half(close[k]), half(wide[k]), half(red[k]), half(fog[k])], 4 * k);
  }
  return { near, field };
}
