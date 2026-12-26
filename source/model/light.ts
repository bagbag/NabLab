import type { GridDefinition } from './grid-field';

/** Speed of light on a Light grid in world units per scene second: a beam crosses a 16:9 view in about a second. */
export const lightSpeed = 1.5;

/**
 * White light is twelve pure colours at whole harmonics of one base frequency, so the light repeats after a fixed
 * period and `lightSamples` evenly spaced samples of it separate the colours exactly: with 28 samples no two of the
 * harmonics 15 to 26, nor their sums, share a bin. The lowest is 700 nm and the highest 404 nm.
 */
const firstHarmonic = 15,
  longestNm = 700;
export const lightSamples = 28;

/** Nanometres; where glass makers quote an index, and what `wavelength` sets the size of. */
export const sodiumLine = 589;
/** The glass resonance in the near ultraviolet: closer to the light than a real glass's, so the colours part further. */
const resonanceNm = 314;
/**
 * The resonance's width over its frequency: glass absorbs near it, so violet fades a little on its way, and what a drag
 * leaves ringing in the glass dies out within about a second.
 */
export const glassLoss = 0.004;

export type Rgb = readonly [number, number, number];
/** Linear sRGB of one wavelength (Wyman, Sloan and Shirley's fit of the CIE 1931 observer), held inside the gamut. */
function spectralRgb(nm: number): Rgb {
  const lobe = (mean: number, below: number, above: number) =>
    Math.exp(-0.5 * ((nm - mean) * (nm < mean ? below : above)) ** 2);
  const x =
      0.362 * lobe(442, 0.0624, 0.0374) +
      1.056 * lobe(599.8, 0.0264, 0.0323) -
      0.065 * lobe(501.1, 0.049, 0.0382),
    y = 0.821 * lobe(568.8, 0.0213, 0.0247) + 0.286 * lobe(530.9, 0.0613, 0.0322),
    z = 1.217 * lobe(437, 0.0845, 0.0278) + 0.681 * lobe(459, 0.0385, 0.0725);
  return [
    Math.max(0, 3.2406 * x - 1.5372 * y - 0.4986 * z),
    Math.max(0, -0.9689 * x + 1.8758 * y + 0.0415 * z),
    Math.max(0, 0.0557 * x - 0.204 * y + 1.057 * z),
  ];
}

export type LightColor = Readonly<{ nm: number; rgb: Rgb }>;
export type LightTone = LightColor & Readonly<{ harmonic: number }>;
/** Scales the colours so that each channel sums to 1: all of them together are white. */
function whiteTogether<T extends LightColor>(colors: readonly T[]): readonly T[] {
  const sum = [0, 1, 2].map((channel) => colors.reduce((total, { rgb }) => total + rgb[channel], 0));
  return colors.map((color) => ({
    ...color,
    rgb: color.rgb.map((value, channel) => value / sum[channel]) as unknown as Rgb,
  }));
}
/** The colours of white light, red first. */
export const lightTones: readonly LightTone[] = whiteTogether(
  Array.from({ length: 12 }, (_, k) => {
    const harmonic = firstHarmonic + k,
      nm = (longestNm * firstHarmonic) / harmonic;
    return { harmonic, nm, rgb: spectralRgb(nm) };
  }),
);
/** White light for rays. Each stands for a band `rayBand` nm wide, and the bands meet, so a fan of them has no gaps. */
export const rayBand = 12;
const rayTones = whiteTogether(
  Array.from({ length: 25 }, (_, k) => ({ nm: 402 + rayBand * k, rgb: spectralRgb(402 + rayBand * k) })),
);
/** The lamp's colours as rays: the band `lampSpectrum` lights, one wave tone (about 20 nm) wide at the least. */
export const rayColors = (color: number, spread: number): readonly LightColor[] =>
  rayTones.filter(({ nm }) => Math.abs(nm - color) <= Math.max(spread / 2, 10));
/** The lamp's half height over the half width at which its beam's amplitude falls to 1/e. */
export const lampWaist = 1.6;

/** How strongly the lamp shines each tone: a band `spread` wide around `color`, faded over one tone at its ends. */
export function lampSpectrum(color: number, spread: number): readonly number[] {
  return lightTones.map(({ nm }, k) => {
    const next = lightTones[k - Math.sign(color - nm)]?.nm ?? color,
      step = Math.max(1, Math.abs(next - nm));
    return Math.min(1, Math.max(0, 1 - (Math.abs(nm - color) - spread / 2) / step));
  });
}

/**
 * Glass as light meets it: a constant part of the permittivity and one resonance (Lorentz), together n² at the sodium
 * line. `dispersion` is the resonance's share: 0 bends every colour alike.
 */
export type Glass = Readonly<{ index: number; dispersion: number }>;
export function glassPermittivity({ index, dispersion }: Glass) {
  const excess = index * index - 1;
  return {
    constant: (1 - dispersion) * excess,
    resonant: dispersion * excess * (1 - (resonanceNm / sodiumLine) ** 2),
  };
}
export function glassIndex(glass: Glass, nm: number): number {
  const { constant, resonant } = glassPermittivity(glass);
  return Math.sqrt(1 + constant + resonant / (1 - (resonanceNm / nm) ** 2));
}
export const lightGlass = (definition: GridDefinition): Glass => {
  const { index = 1, dispersion = 0 } = definition.inputs.glass?.mapping ?? {};
  return { index, dispersion };
};

/** The strongest resonance the Index and Dispersion ranges allow, which the slice must stay stable for. */
export const strongestGlass = { index: 1.8, dispersion: 1 } as const;

/**
 * The slice in cells of light travel, and slices between samples. The leapfrog with the 4th-order stencil and the
 * resonance's stiffness holds below nu² (32/3 + (2π/resonance)² resonant) = 4; the slice then divides the light's
 * period exactly.
 */
export function lightClock(definition: GridDefinition) {
  const cells = (nm: number) => (definition.params.wavelength * definition.size * nm) / sodiumLine,
    stiffness = (2 * Math.PI) / cells(resonanceNm),
    limit = 2 / Math.sqrt(32 / 3 + stiffness ** 2 * glassPermittivity(strongestGlass).resonant),
    period = firstHarmonic * cells(longestNm),
    stride = Math.ceil(period / (definition.timeStep * limit * lightSamples)),
    nu = period / (stride * lightSamples);
  return { nu, stride, slices: stride * lightSamples, resonance: nu * stiffness };
}
