import type { Buffer } from 'vgpu/core';

import type { FieldObjectDefinition } from '../model/field-document';
import type { OrderedFieldProgram, ResidentInputBinding } from './field-plan';
import type { WebGpuContext } from './webgpu-context';

export type FieldInputRegion = Readonly<
  { id: string; wordOffset: number; samples: number } & (
    | { kind: 'painted'; values: readonly number[] }
    | { kind: 'custom'; job: number }
  )
>;
export type FieldInputLayout = Readonly<{
  bindings: readonly ResidentInputBinding[];
  regions: readonly FieldInputRegion[];
  byteLength: number;
}>;
export type FieldRawCustomInput = Readonly<{ id: string; job: number; values: Float32Array<ArrayBuffer> }>;
declare const inputCandidateBrand: unique symbol;
export type FieldInputCandidate = Readonly<{ [inputCandidateBrand]: true }>;

/** Metadata only. Paint has one resident region even when several output jobs consume it. */
export function describeFieldInputs(
  program: OrderedFieldProgram,
  index: ReadonlyMap<string, FieldObjectDefinition>,
): FieldInputLayout {
  const regions: FieldInputRegion[] = [],
    bindings: ResidentInputBinding[] = [],
    paint = new Map<string, FieldInputRegion>();
  let words = 0;
  program.jobs.forEach((job, jobIndex) => {
    for (const instructionIndex of job.validationEntries) {
      const instruction = program.instructions[instructionIndex];
      if (instruction.kind !== 'resident-input') {
        continue;
      }
      const node = index.get(instruction.id);
      if (node?.kind !== 'field') {
        throw Error(`Missing admitted resident input '${instruction.id}'`);
      }
      let region: FieldInputRegion;
      if (instruction.inputKind === 'painted' && node.producer.kind === 'painted') {
        const previous = paint.get(node.id);
        region = previous ?? {
          kind: 'painted',
          id: node.id,
          wordOffset: words,
          samples: node.producer.samples,
          values: node.producer.values,
        };
        if (!previous) {
          paint.set(node.id, region);
          regions.push(region);
          words += region.samples ** 2;
        }
      } else if (
        instruction.inputKind === 'custom' &&
        node.producer.kind === 'influence' &&
        node.producer.formula === 'custom'
      ) {
        region = { kind: 'custom', id: node.id, job: jobIndex, wordOffset: words, samples: job.samples };
        regions.push(region);
        words += region.samples ** 2;
      } else {
        throw Error(`Resident input family changed for '${node.id}'`);
      }
      if (!Number.isSafeInteger(words) || words > 0x3fffffff) {
        throw Error('Resident input layout exceeds uint32 byte addressing');
      }
      bindings.push({ id: node.id, job: jobIndex, wordOffset: region.wordOffset, samples: region.samples });
    }
  });
  return { bindings, regions, byteLength: Math.max(4, words * 4) };
}

type State = { layout: FieldInputLayout; buffer?: Buffer };
type Pending = State & { token: FieldInputCandidate; borrowed: boolean };
export interface FieldWebGpuInputs {
  stage(layout: FieldInputLayout, custom: readonly FieldRawCustomInput[]): Promise<FieldInputCandidate>;
  candidateBuffer(token: FieldInputCandidate): GPUBuffer | undefined;
  /** Borrowed read-only until the next successful accept or disposal. */
  committedBuffer(): GPUBuffer | undefined;
  accept(token: FieldInputCandidate): void;
  abort(token: FieldInputCandidate): void;
  dispose(): void;
  readonly stats: Readonly<{
    stageCount: number;
    inputUploadBytes: number;
    paintUploadBytes: number;
    customUploadBytes: number;
    copyBytes: number;
    paintPackCount: number;
    liveBuffers: number;
    liveBufferBytes: number;
    nativeCpuSamples: 0;
  }>;
}

/** Concrete admitted-input lifetime: no CPU concatenation, field sampling or custom evaluation. */
export function createFieldWebGpuInputs(context: WebGpuContext): FieldWebGpuInputs {
  const device = context.device,
    gpu = device.gpu;
  const maxBytes = Math.min(
    context.capabilities.limits.maxBufferSize,
    context.capabilities.limits.maxStorageBufferBindingSize,
  );
  const owned = new Set<Buffer>();
  const stats = {
    stageCount: 0,
    inputUploadBytes: 0,
    paintUploadBytes: 0,
    customUploadBytes: 0,
    copyBytes: 0,
    paintPackCount: 0,
    liveBuffers: 0,
    liveBufferBytes: 0,
    nativeCpuSamples: 0 as const,
  };
  let committed: State | undefined, pending: Pending | undefined, spare: Buffer | undefined;
  let disposed = false,
    staging = false,
    detach = () => {};
  function alive() {
    if (disposed) {
      throw Error('Resident inputs disposed');
    }
    context.assertAlive();
  }
  function allocate(bytes: number) {
    const buffer = device.createBuffer({ size: bytes, usage: ['storage', 'copy_src', 'copy_dst'] });
    owned.add(buffer);
    stats.liveBuffers++;
    stats.liveBufferBytes += bytes;
    return buffer;
  }
  function drop(buffer: Buffer | undefined) {
    if (buffer && owned.delete(buffer)) {
      buffer.destroy();
      stats.liveBuffers--;
      stats.liveBufferBytes -= buffer.options.size;
    }
  }
  function cleanup() {
    for (const buffer of owned) {
      drop(buffer);
    }
    committed = pending = undefined;
    spare = undefined;
    detach();
  }
  detach = context.onDispose(() => {
    disposed = true;
    cleanup();
  });
  function candidate(token: FieldInputCandidate): Pending {
    if (!pending || pending.token !== token) {
      throw Error('Stale or wrong-owner resident input candidate');
    }
    return pending;
  }
  function sameRegion(a: FieldInputRegion, b: FieldInputRegion): boolean {
    return (
      a.kind === 'painted' &&
      b.kind === 'painted' &&
      a.id === b.id &&
      a.samples === b.samples &&
      a.values === b.values
    );
  }
  return {
    get stats() {
      return { ...stats };
    },
    async stage(layout, custom) {
      alive();
      context.assertIdle();
      if (pending || staging) {
        throw Error('Resident input candidate pending');
      }
      if (
        !Number.isSafeInteger(layout.byteLength) ||
        layout.byteLength < 4 ||
        layout.byteLength % 4 ||
        layout.byteLength > maxBytes
      ) {
        throw Error('Resident inputs exceed actual device buffer/binding limits');
      }
      const copied: FieldInputLayout = {
        byteLength: layout.byteLength,
        bindings: layout.bindings.map((binding) => ({ ...binding })),
        regions: layout.regions.map((region) => ({ ...region })),
      };
      const raw = new Map<string, FieldRawCustomInput>();
      for (const input of custom) {
        const key = `${input.job}\0${input.id}`;
        if (
          raw.has(key) ||
          !(input.values instanceof Float32Array) ||
          !(input.values.buffer instanceof ArrayBuffer)
        ) {
          throw Error('Invalid or duplicate raw custom input');
        }
        raw.set(key, input);
      }
      let wordOffset = 0,
        customCount = 0;
      for (const region of copied.regions) {
        if (
          !Number.isSafeInteger(region.samples) ||
          region.samples < 2 ||
          region.samples > 1024 ||
          region.wordOffset !== wordOffset
        ) {
          throw Error('Invalid resident input region layout');
        }
        wordOffset += region.samples ** 2;
        if (region.kind === 'custom') {
          const input = raw.get(`${region.job}\0${region.id}`);
          customCount++;
          if (!input || input.values.length !== region.samples ** 2) {
            throw Error('Missing or incorrectly sized raw custom input');
          }
        }
      }
      if (Math.max(4, wordOffset * 4) !== copied.byteLength || raw.size !== customCount) {
        throw Error('Resident input regions do not match supplied data');
      }
      const unchanged =
        committed &&
        copied.byteLength === committed.layout.byteLength &&
        copied.regions.length === committed.layout.regions.length &&
        copied.regions.every(
          (region, i) =>
            region.wordOffset === committed!.layout.regions[i].wordOffset &&
            sameRegion(region, committed!.layout.regions[i]),
        );
      const token = Object.freeze({}) as FieldInputCandidate;
      if (!copied.regions.length || unchanged) {
        pending = {
          token,
          layout: copied,
          buffer: unchanged ? committed!.buffer : undefined,
          borrowed: !!unchanged,
        };
        stats.stageCount++;
        return token;
      }
      staging = true;
      let output: Buffer | undefined;
      try {
        await context.run(async (scope) =>
          scope(async () => {
            if (spare && spare.options.size !== copied.byteLength) {
              drop(spare);
              spare = undefined;
            }
            output = spare ?? allocate(copied.byteLength);
            spare = undefined;
            const encoder = gpu.createCommandEncoder();
            let copiedBytes = 0;
            for (const region of copied.regions) {
              const bytes = region.samples ** 2 * 4;
              if (region.kind === 'painted') {
                const old = committed?.layout.regions.find((previous) => sameRegion(region, previous));
                if (old && committed?.buffer) {
                  encoder.copyBufferToBuffer(
                    committed.buffer.gpu,
                    old.wordOffset * 4,
                    output.gpu,
                    region.wordOffset * 4,
                    bytes,
                  );
                  copiedBytes += bytes;
                } else {
                  const values = Float32Array.from(region.values);
                  if (values.length !== region.samples ** 2) {
                    throw Error('Admitted paint layout changed');
                  }
                  output.write(values, region.wordOffset * 4);
                  stats.paintPackCount++;
                  stats.inputUploadBytes += bytes;
                  stats.paintUploadBytes += bytes;
                }
              } else {
                output.write(raw.get(`${region.job}\0${region.id}`)!.values, region.wordOffset * 4);
                stats.inputUploadBytes += bytes;
                stats.customUploadBytes += bytes;
              }
            }
            if (copiedBytes) {
              gpu.queue.submit([encoder.finish()]);
              stats.copyBytes += copiedBytes;
            }
          }),
        );
        alive();
        pending = { token, layout: copied, buffer: output, borrowed: false };
        output = undefined;
        stats.stageCount++;
        return token;
      } catch (error) {
        drop(output);
        throw error;
      } finally {
        staging = false;
      }
    },
    candidateBuffer(token) {
      return candidate(token).buffer?.gpu;
    },
    committedBuffer() {
      alive();
      return committed?.buffer?.gpu;
    },
    accept(token) {
      const value = candidate(token);
      if (!value.borrowed && committed?.buffer) {
        drop(spare);
        spare = committed.buffer;
      }
      committed = value;
      pending = undefined;
    },
    abort(token) {
      const value = candidate(token);
      if (!value.borrowed && value.buffer) {
        drop(spare);
        spare = value.buffer;
      }
      pending = undefined;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      context.deferCleanup(cleanup);
    },
  };
}
