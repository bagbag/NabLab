import { compositionTransformPoint, type CompositionFrame } from '../composition';
import type { FieldDocument } from '../model/field-document';
import type { FieldGeneration } from '../model/field-generation';
import { isStockOpticalHalfAdder } from '../model/field-scenes';
import { gridCellTransform, gridLattice, gridOutputPlane } from '../model/grid-field';
import { opticalHalfAdderCalibration, opticalHalfAdderFixture } from '../model/optical-half-adder';
import { createPresentationReads } from './presentation-read';
import type { WebGpuContext } from './webgpu-context';

type DetectorSample = Readonly<{ time: number; strengths: readonly [number, number] }>;
export type OpticalHalfAdderReadout = Readonly<{
  grid: string;
  basis: number;
  status: 'propagating' | 'uncalibrated' | 'unavailable' | 'ready';
  sample?: DetectorSample;
  bits?: readonly [boolean, boolean];
}>;

export function createOpticalHalfAdderReader() {
  // The paired strengths are a sampled instrument. Hold a completed reading of this input state while
  // the next playback sample is in flight, even if the scene clock advances faster than the queue.
  const reads = createPresentationReads<DetectorSample>({ keepWhilePending: true });
  let document: FieldDocument | undefined;
  let fixture: ReturnType<typeof opticalHalfAdderFixture>;
  let calibrated = false;
  let running = false;
  let windowEnds = 0;
  let basis = 0;

  function accept(
    nextDocument: FieldDocument,
    time: number,
    reset: boolean,
    disturbedGrids: readonly string[],
    gridRunning: (grid: string) => boolean,
  ) {
    let restart = reset || (!!fixture && disturbedGrids.includes(fixture.grid.id));
    if (document !== nextDocument) {
      const previous = fixture;
      const wasCalibrated = calibrated;
      fixture = opticalHalfAdderFixture(nextDocument);
      document = nextDocument;
      calibrated = fixture !== undefined && isStockOpticalHalfAdder(nextDocument);
      restart ||=
        previous?.grid.id !== fixture?.grid.id ||
        wasCalibrated !== calibrated ||
        previous?.inputs[0].enabled !== fixture?.inputs[0].enabled ||
        previous?.inputs[1].enabled !== fixture?.inputs[1].enabled;
      if (!fixture && previous) {
        reads.forget(previous.grid.id);
      }
    }
    const nextRunning = !!fixture && gridRunning(fixture.grid.id);
    restart ||= running !== nextRunning;
    running = nextRunning;
    if (restart && fixture) {
      windowEnds = time + 13;
      basis++;
      reads.forget(fixture.grid.id);
    }
  }

  async function read({
    context,
    source,
    frames,
    offset,
    generation,
    time,
    exact,
    halted,
  }: Readonly<{
    context: WebGpuContext;
    source: GPUBuffer;
    frames: () => ReadonlyMap<string, CompositionFrame>;
    offset: number;
    generation: FieldGeneration;
    time: number;
    exact: boolean;
    halted: boolean;
  }>): Promise<OpticalHalfAdderReadout | undefined> {
    if (!fixture) {
      return;
    }
    const { grid, assembly } = fixture;
    const gridId = grid.id;
    const identity = { grid: gridId, basis };
    if (halted || !running) {
      return { ...identity, status: 'unavailable' };
    }
    const sample = await reads.get(gridId, String(basis), generation, time, exact, async () => {
      const world = frames();
      const gridFrame = world.get(gridId);
      const installationFrame = world.get(assembly.id);
      if (!gridFrame || !installationFrame) {
        return;
      }
      const { nx, ny } = gridLattice(grid.grid, grid.frame);
      const [a, b, c, d, e, f] = gridCellTransform(grid, gridFrame);
      const toCell = (x: number, y: number) => {
        const p = compositionTransformPoint(installationFrame, x, y);
        return { x: a * p.x + b * p.y + c, y: d * p.x + e * p.y + f };
      };
      const { apertures } = opticalHalfAdderCalibration;
      const sum = apertureTaps(apertures.sum, toCell, nx, ny);
      const carry = apertureTaps(apertures.carry, toCell, nx, ny);
      if (!sum || !carry) {
        return;
      }
      const taps = [...sum, ...carry];
      const plane = gridOutputPlane(grid.grid, nx * ny, 'density');
      const gpu = context.device.gpu;
      const staging = gpu.createBuffer({ size: 4 * taps.length, usage: 0x08 | 0x01 });
      try {
        const encoder = gpu.createCommandEncoder();
        for (const [index, tap] of taps.entries()) {
          encoder.copyBufferToBuffer(source, 4 * (offset + plane.word + tap.cell), staging, 4 * index, 4);
        }
        context.submit(encoder);
        await staging.mapAsync(0x01);
        const values = new Float32Array(staging.getMappedRange());
        if (values.some((value) => !Number.isFinite(value) || value < 0)) {
          return;
        }
        const integral = (port: readonly Tap[], start: number) =>
          port.reduce((total, { weight }, index) => total + values[start + index] * weight, 0);
        return { time, strengths: [integral(sum, 0), integral(carry, sum.length)] };
      } finally {
        staging.destroy();
      }
    });
    if (!calibrated) {
      return { ...identity, status: 'uncalibrated', sample };
    }
    if (time < windowEnds) {
      return { ...identity, status: 'propagating', sample };
    }
    if (!sample || sample.time < windowEnds) {
      return { ...identity, status: 'unavailable', sample };
    }
    const { thresholds } = opticalHalfAdderCalibration;
    return {
      ...identity,
      status: 'ready',
      sample,
      bits: [sample.strengths[0] >= thresholds.sum, sample.strengths[1] >= thresholds.carry],
    };
  }

  return {
    accept,
    gridId: () => fixture?.grid.id,
    acceptedBasis: () => (fixture ? basis : undefined),
    read,
  };
}

type Point = Readonly<{ x: number; y: number }>;
type Aperture = Readonly<{ x: number; y: number; halfWidth: number }>;
type Tap = Readonly<{ cell: number; weight: number }>;

function apertureTaps(
  aperture: Aperture,
  toCell: (x: number, y: number) => Point,
  columns: number,
  rows: number,
): readonly Tap[] | undefined {
  const end0 = toCell(aperture.x, aperture.y - aperture.halfWidth);
  const end1 = toCell(aperture.x, aperture.y + aperture.halfWidth);
  const low = Math.min(end0.y, end1.y);
  const high = Math.max(end0.y, end1.y);
  const column = Math.round((end0.x + end1.x) / 2);
  // The authored transverse cut maps to one column; a clipped or independently rotated cut is unavailable.
  if (
    Math.abs(end0.x - end1.x) > 1e-6 ||
    column < 0 ||
    column >= columns ||
    low < -0.5 ||
    high > rows - 0.5 ||
    high <= low
  ) {
    return undefined;
  }
  const lengthPerRow = (2 * aperture.halfWidth) / (high - low);
  const taps: Tap[] = [];
  for (let row = Math.floor(low + 0.5); row < high + 0.5; row++) {
    const overlap = Math.min(high, row + 0.5) - Math.max(low, row - 0.5);
    if (overlap > 0) {
      taps.push({ cell: row * columns + column, weight: overlap * lengthPerRow });
    }
  }
  return taps;
}
