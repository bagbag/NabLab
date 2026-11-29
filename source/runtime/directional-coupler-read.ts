import type { CompositionFrame } from '../composition';
import { directionalCouplerFixture } from '../model/directional-coupler';
import type { FieldDocument } from '../model/field-document';
import type { FieldGeneration } from '../model/field-generation';
import { readOpticalApertures, type OpticalStrengths } from './optical-aperture-read';
import { createPresentationReads } from './presentation-read';
import type { WebGpuContext } from './webgpu-context';

type Sample = Readonly<{ time: number; strengths: OpticalStrengths }>;

export type DirectionalCouplerReading = Readonly<{
  basis: number;
  status: 'reading' | 'available' | 'unavailable';
  sample?: Sample;
}>;

export function createDirectionalCouplerReader() {
  const reads = createPresentationReads<Sample>({ keepWhilePending: true });
  let document: FieldDocument | undefined;
  let fixture: ReturnType<typeof directionalCouplerFixture>;
  let running = false;
  let basis = 0;

  function accept(
    nextDocument: FieldDocument,
    reset: boolean,
    disturbed: readonly string[],
    gridRunning: (id: string) => boolean,
  ) {
    const previous = fixture;
    const edited = document !== nextDocument;
    if (edited) {
      document = nextDocument;
      fixture = directionalCouplerFixture(nextDocument);
    }
    const id = fixture?.grid.id;
    const nextRunning = id !== undefined && gridRunning(id) && fixture!.launch.enabled;
    if (previous && previous.grid.id !== id) {
      reads.forget(previous.grid.id);
    }
    if (id && (edited || reset || disturbed.includes(id) || running !== nextRunning)) {
      basis++;
      reads.forget(id);
    }
    running = nextRunning;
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
  }>): Promise<DirectionalCouplerReading | undefined> {
    if (!fixture) {
      return;
    }
    const { grid, assembly } = fixture;
    const currentBasis = basis;
    if (halted || !running) {
      return { basis: currentBasis, status: 'unavailable' };
    }
    const sample = await reads.get(grid.id, String(currentBasis), generation, time, exact, async () => {
      const [strengths] = await readOpticalApertures(
        context,
        source,
        [{ grid, offset }],
        assembly.id,
        frames(),
      );
      return strengths && { time, strengths };
    });
    return sample
      ? { basis: currentBasis, status: 'available', sample }
      : { basis: currentBasis, status: 'reading' };
  }

  return { accept, read, gridId: () => fixture?.grid.id, acceptedBasis: () => (fixture ? basis : undefined) };
}
