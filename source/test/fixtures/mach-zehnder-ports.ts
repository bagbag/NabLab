import { expect } from 'vite-plus/test';

import { type FieldDocument, type GridFieldObject } from '../../model/field-document';
import { waveSpeed } from '../../model/grid-field';
import { machZehnderPoint } from '../../model/mach-zehnder-phase-switch';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';

export const id = 'grid-mach-zehnder';
export const phasePlateId = 'mach-zehnder-phase-plate';
export const wavelength = 0.1;
export const period = wavelength / waveSpeed;
export const capturePeriods = [25.5, 27] as const;
export type Point = readonly [number, number];
export type Phasor = Point;

export function gridOf(document: FieldDocument): GridFieldObject {
  const grid = document.root.children.find((object) => object.kind === 'grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the authored interferometer grid');
  }
  return grid;
}

export function opticalPoint(x: number, y: number): Point {
  const point = machZehnderPoint(x, y);
  return [point.x, point.y];
}

export async function observe(
  session: FieldSession,
  commit: FieldSessionCommit,
  object: string,
  output: 'amplitude' | 'value',
  points: readonly Point[],
) {
  const descriptor = commit.outputs.find(
    ({ descriptor: candidate }) => candidate.ref.object === object && candidate.ref.output === output,
  )?.descriptor;
  if (!descriptor) {
    throw Error(`Missing native ${object} ${output}`);
  }
  const reading = await session.observe(
    {
      kind: 'samples',
      view: 0,
      ...(output === 'value' && { source: 'drawn' }),
      output: descriptor.ref,
      latticeId: descriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points,
    },
    commit.generation.document,
  );
  if (
    reading.kind !== 'samples' ||
    reading.samples.length !== points.length ||
    reading.samples.some((sample) => !sample.nativeValid || !sample.components.every(Number.isFinite))
  ) {
    throw Error(`Expected valid native ${object} ${output} samples`);
  }
  expect(reading.generation).toMatchObject({
    session: commit.generation.session,
    document: commit.generation.document,
  });
  expect(reading.time).toBeGreaterThanOrEqual(commit.time);
  return reading;
}
export const transverse = Array.from({ length: 33 }, (_, i) => (i - 16) / 8);
export const longitudinal = [-3 / 8, -1 / 8, 1 / 8, 3 / 8];
export const pointsPerCut = transverse.length * longitudinal.length;

export function cuts() {
  const eastCut = (x: number, y: number) =>
    transverse.flatMap((cross) => longitudinal.map((along) => opticalPoint(x + along, y + cross)));
  return {
    incident: eastCut(2.5, 8),
    right: eastCut(15.5, 16),
    upper: transverse.flatMap((cross) => longitudinal.map((along) => opticalPoint(12.5 + cross, 19 + along))),
  };
}

export function incidentDirection(incident: readonly Phasor[]) {
  let real = 0;
  let imaginary = 0;
  for (let cross = 0; cross < transverse.length; cross++) {
    for (let i = 0; i < longitudinal.length - 1; i++) {
      const at = cross * longitudinal.length + i;
      const [a, b] = incident[at];
      const [c, d] = incident[at + 1];
      real += a * c + b * d;
      imaginary += a * d - b * c;
    }
  }
  return Math.atan2(imaginary, real);
}

export function directionalPower(phasors: readonly Phasor[], quarterTurn: number) {
  let sum = 0;
  for (let cross = 0; cross < transverse.length; cross++) {
    let real = 0;
    let imaginary = 0;
    for (let i = 0; i < longitudinal.length; i++) {
      const [a, b] = phasors[cross * longitudinal.length + i];
      const phase = quarterTurn * i;
      real += a * Math.cos(phase) + b * Math.sin(phase);
      imaginary += b * Math.cos(phase) - a * Math.sin(phase);
    }
    const weight = cross === 0 || cross === transverse.length - 1 ? 0.5 : 1;
    sum += (weight * (real * real + imaginary * imaginary)) / longitudinal.length ** 2;
  }
  return (sum * wavelength) / 8;
}

export async function nativePorts(session: FieldSession, commit: FieldSessionCommit, grid: GridFieldObject) {
  const { right, upper } = cuts();
  const native = await observe(session, commit, grid.id, 'amplitude', [...right, ...upper]);
  const phasors = native.samples.map(({ components: [a, b] }): Phasor => [a, b]);
  return { time: native.time, right: phasors.slice(0, pointsPerCut), upper: phasors.slice(pointsPerCut) };
}
export type PortSample = Awaited<ReturnType<typeof nativePorts>>;

export function powers(frame: PortSample, turn: number) {
  const right = directionalPower(frame.right, turn);
  const upper = directionalPower(frame.upper, turn);
  const total = right + upper;
  return {
    right,
    upper,
    total,
    rightShare: right / total,
    upperShare: upper / total,
    rightBackward: directionalPower(frame.right, -turn),
    upperBackward: directionalPower(frame.upper, -turn),
  };
}
