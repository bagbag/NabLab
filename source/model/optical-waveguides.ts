const samples = 993;
const span = 3.1;
const halfWidth = 0.03;
const approachStart = 0.18;
const bendLength = 0.4;

export const coupledWaveguideGeometry = {
  samples,
  guideSpan: span,
  closeStart: approachStart + bendLength,
  shortEnd: 1.208,
  // A 16:9 or 16:10 view shows both ends, with the inputs right of the scene's card.
  gridFrame: { centerX: 0.775, centerY: 0.5, width: 2.4, height: 1.5, units: 'scaled' },
  apertures: [
    { x: 1.8, y: 0.4, halfWidth },
    { x: 1.8, y: 0.6, halfWidth },
  ],
} as const;

const cosineEase = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return 0.5 * (1 - Math.cos(Math.PI * t));
};

let shortGuide: readonly number[] | undefined;

export function coupledWaveguideValues(
  closeEnd: number = coupledWaveguideGeometry.shortEnd,
): readonly number[] {
  if (closeEnd === coupledWaveguideGeometry.shortEnd && shortGuide) {
    return shortGuide;
  }
  const center = (samples - 1) / 2;
  const offsets = Array.from({ length: samples }, (_, i) => {
    const x = 0.75 + span * (i / (samples - 1) - 0.5);
    const approach = 1 - cosineEase((x - approachStart) / bendLength);
    const exit = cosineEase((x - closeEnd) / bendLength);
    const offset = (0.075 + 0.125 * (approach + exit)) / 2;
    const upperGuideCenter = 0.5 - offset;
    return 0.5 - upperGuideCenter;
  });
  const values = Array<number>(samples * samples);
  for (let row = 0; row <= center; row++) {
    const offset = ((center - row) * span) / (samples - 1);
    for (let column = 0; column < samples; column++) {
      const index = Math.abs(offset - offsets[column]) < halfWidth ? 0.5 : 0;
      values[row * samples + column] = index;
      values[(samples - 1 - row) * samples + column] = index;
    }
  }
  if (closeEnd === coupledWaveguideGeometry.shortEnd) {
    shortGuide = values;
  }
  return values;
}

export function coupledWaveguideLaunchProfile() {
  const halfRows = 12;
  const rowSpacing = 2 / 320;
  const u = 1.128212;
  const w = 2.380484;
  const profile = Array.from({ length: 2 * halfRows + 1 }, (_, i) => {
    const offset = (i - halfRows) * rowSpacing;
    const distance = Math.abs(offset) / halfWidth;
    const weight = distance <= 1 ? Math.cos(u * distance) : Math.cos(u) * Math.exp(-w * (distance - 1));
    return { offset, weight };
  });
  const totalWeight = profile.reduce((sum, source) => sum + source.weight, 0);
  return profile.map(({ offset, weight }) => ({ offset, amplitude: (0.12 * weight) / totalWeight }));
}
