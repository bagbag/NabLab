import type { CompositionFrame } from '../composition';
import type { FieldDocument } from '../model/field-document';
import type { FieldGeneration } from '../model/field-generation';
import { isStockOpticalHalfAdder } from '../model/field-scenes';
import { opticalHalfAdderCalibration, opticalHalfAdderFixture } from '../model/optical-half-adder';
import { readOpticalApertures } from './optical-aperture-read';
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
      const [strengths] = await readOpticalApertures(
        context,
        source,
        [{ grid, offset }],
        assembly.id,
        frames(),
      );
      return strengths && { time, strengths };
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
