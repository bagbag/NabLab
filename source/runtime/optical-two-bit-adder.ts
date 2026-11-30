import type { CompositionFrame } from '../composition';
import type { FieldDocument } from '../model/field-document';
import { isStockOpticalTwoBitAdder } from '../model/field-scenes';
import { opticalHalfAdderCalibration } from '../model/optical-half-adder';
import { opticalTwoBitAdderFixture, type OpticalTwoBitAdderFixture } from '../model/optical-two-bit-adder';
import { readOpticalApertures, type OpticalStrengths } from './optical-aperture-read';
import type { WebGpuContext } from './webgpu-context';

type Bits = readonly [boolean, boolean];
type Sample = Readonly<{ time: number; strengths: readonly (OpticalStrengths | undefined)[] }>;
type Chain = Readonly<{
  fixture: OpticalTwoBitAdderFixture;
  basis: object;
  calibrated: boolean;
  available: boolean;
  inputs: readonly boolean[];
  drives: Bits;
  upstreamEnds: number;
  downstreamEnds: number;
  sample?: Sample;
}>;
export type OpticalTwoBitReadout = Readonly<{
  status: 'upstream' | 'restored' | 'measuring' | 'uncalibrated' | 'unavailable' | 'ready';
  sample?: Sample;
  drives: Bits;
  result?: readonly [boolean, boolean, boolean];
}>;

const settleSeconds = 13;
const readInterval = 0.35;
const off = [false, false] as const;
const { thresholds } = opticalHalfAdderCalibration;
const sum = (strengths: OpticalStrengths) => strengths[0] >= thresholds.sum;
const carry = (strengths: OpticalStrengths) => strengths[1] >= thresholds.carry;

export function createOpticalTwoBitAdder() {
  let accepted: Chain | undefined;
  let seenDocument: FieldDocument | undefined;
  let fixture: OpticalTwoBitAdderFixture | undefined;
  let calibrated = false;
  let pending: { basis: object; time: number; ready: Promise<Sample>; sample?: Sample } | undefined;

  function measure(chain: Chain, sample: Sample, time: number): Chain {
    const [low, high] = sample.strengths;
    if (chain.calibrated && sample.time >= chain.upstreamEnds && low && high) {
      const drives = [sum(high), carry(low)] as const;
      if (drives[0] !== chain.drives[0] || drives[1] !== chain.drives[1]) {
        return { ...chain, drives, downstreamEnds: time + settleSeconds, sample };
      }
    }
    return { ...chain, sample };
  }

  function plan(
    document: FieldDocument,
    time: number,
    reset: boolean,
    disturbedGrids: readonly string[],
    gridRunning: (id: string) => boolean,
  ) {
    if (seenDocument !== document) {
      seenDocument = document;
      fixture = opticalTwoBitAdderFixture(document);
      calibrated = fixture !== undefined && isStockOpticalTwoBitAdder(document, fixture);
    }
    if (!fixture) {
      return;
    }
    const available = fixture.stages.every(({ grid }) => gridRunning(grid.id));
    const inputs = fixture.stages.slice(0, 2).flatMap(({ inputs }) => inputs.map(({ enabled }) => enabled));
    const disturbed = fixture.stages.map(({ grid }) => disturbedGrids.includes(grid.id));
    const old = accepted;
    if (reset || !old || old.available !== available || old.calibrated !== calibrated) {
      return {
        fixture,
        basis: {},
        calibrated,
        available,
        inputs,
        drives: off,
        upstreamEnds: time + settleSeconds,
        downstreamEnds: time + settleSeconds,
      };
    }
    const upstreamChanged =
      disturbed[0] || disturbed[1] || inputs.some((enabled, index) => enabled !== old.inputs[index]);
    if (upstreamChanged || disturbed[2]) {
      return {
        ...old,
        fixture,
        inputs,
        basis: {},
        sample: undefined,
        upstreamEnds: upstreamChanged ? time + settleSeconds : old.upstreamEnds,
        downstreamEnds: disturbed[2] ? time + settleSeconds : old.downstreamEnds,
      };
    }
    const current = old.fixture === fixture ? old : { ...old, fixture };
    // A read may arrive after the next edit. Only another transaction on its physics basis can apply it.
    return pending?.basis === current.basis && pending.sample && pending.sample !== current.sample
      ? measure(current, pending.sample, time)
      : current;
  }

  function applyDrives(chain: Chain | undefined, gridId: string): ReadonlyMap<string, boolean> | undefined {
    if (chain?.available && chain.calibrated && chain.fixture.stages[2].grid.id === gridId) {
      return new Map(chain.fixture.stages[2].inputs.map(({ id }, index) => [id, chain.drives[index]]));
    }
  }

  function publish(
    chain: Chain | undefined,
    time: number,
    exact: boolean,
    context: WebGpuContext,
    source: GPUBuffer | undefined,
    offsets: ReadonlyMap<string, number>,
    frames: ReadonlyMap<string, CompositionFrame>,
    gridHealthy: (id: string) => boolean,
  ): OpticalTwoBitReadout | Promise<OpticalTwoBitReadout> | undefined {
    accepted = chain;
    if (!chain || pending?.basis !== chain.basis) {
      pending = undefined;
    }
    if (!chain) {
      return;
    }
    if (!chain.available || !source || !chain.fixture.stages.every(({ grid }) => gridHealthy(grid.id))) {
      return { status: 'unavailable', drives: chain.drives };
    }
    const sampledAt = pending?.time ?? -Infinity;
    const reachedWindow =
      chain.calibrated &&
      [chain.upstreamEnds, chain.downstreamEnds].some((end) => sampledAt < end && time >= end);
    if ((!pending || pending.sample) && (reachedWindow || time - sampledAt >= readInterval)) {
      const grids = chain.fixture.stages.map(({ grid }) => ({ grid, offset: offsets.get(grid.id)! }));
      const ready = readOpticalApertures(context, source, grids, chain.fixture.assembly.id, frames)
        .catch(() => [])
        .then((strengths) => ({ time, strengths }));
      const ticket = { basis: chain.basis, time, ready, sample: undefined as Sample | undefined };
      pending = ticket;
      void ready.then((sample) => {
        ticket.sample = sample;
      });
    }
    if (exact && pending) {
      const captured = chain;
      return pending.ready.then((sample): OpticalTwoBitReadout => {
        const measured = sample === captured.sample ? captured : measure(captured, sample, time);
        if (measured.drives !== captured.drives) {
          // This pass already applied the old drives. The next plan consumes the pending sample.
          return { status: 'restored', sample, drives: captured.drives };
        }
        accepted = measured;
        return readout(measured, time);
      });
    }
    return readout(chain, time);
  }

  return { plan, applyDrives, publish };
}

function readout(chain: Chain, time: number): OpticalTwoBitReadout {
  const { sample, drives } = chain;
  const current = { sample, drives };
  if (!chain.calibrated) {
    return { ...current, status: 'uncalibrated' };
  }
  if (time < chain.upstreamEnds) {
    return { ...current, status: 'upstream' };
  }
  if (time < chain.downstreamEnds) {
    return { ...current, status: 'restored' };
  }
  const [low, high, restored] = sample?.strengths ?? [];
  if (
    !sample ||
    sample.time < Math.max(chain.upstreamEnds, chain.downstreamEnds) ||
    !low ||
    !high ||
    !restored
  ) {
    return {
      ...current,
      status:
        sample && sample.time >= Math.max(chain.upstreamEnds, chain.downstreamEnds)
          ? 'unavailable'
          : 'measuring',
    };
  }
  return { ...current, status: 'ready', result: [carry(high) || carry(restored), sum(restored), sum(low)] };
}
