import type { Buffer } from 'vgpu/core';

import type { FieldObjectDefinition } from '../model/field-document';
import type { OrderedFieldProgram, ResidentInputBinding } from './field-plan';
import type { WebGpuContext } from './webgpu-context';

export type FieldInputRegion = Readonly<
  { id: string; wordOffset: number; samples: number } & (
    | { kind: 'painted'; values: readonly number[] }
    | { kind: 'custom' }
  )
>;
export type FieldInputLayout = Readonly<{
  bindings: readonly ResidentInputBinding[];
  regions: readonly FieldInputRegion[];
  byteLength: number;
}>;
export type FieldRawCustomInput = Readonly<{ id: string; values: Float32Array<ArrayBuffer> }>;

/**
 * Metadata only. Each paint or custom source has one resident region however many roots read it. Custom values are
 * sampled at the nodes of the analysis density over the scene square: density + 1 samples per side (fx-5zkl).
 */
export function describeFieldInputs(
  program: OrderedFieldProgram,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  density: number,
): FieldInputLayout {
  const regions: FieldInputRegion[] = [],
    bindings: ResidentInputBinding[] = [];
  let words = 0;
  for (const instructionIndex of program.closure) {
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
      region = {
        kind: 'painted',
        id: node.id,
        wordOffset: words,
        samples: node.producer.samples,
        values: node.producer.values,
      };
    } else if (
      instruction.inputKind === 'custom' &&
      node.producer.kind === 'influence' &&
      node.producer.formula === 'custom'
    ) {
      region = { kind: 'custom', id: node.id, wordOffset: words, samples: density + 1 };
    } else {
      throw Error(`Resident input family changed for '${node.id}'`);
    }
    regions.push(region);
    words += region.samples ** 2;
    if (!Number.isSafeInteger(words) || words > 0x3fffffff) {
      throw Error('Resident input layout exceeds uint32 byte addressing');
    }
    bindings.push({ id: node.id, wordOffset: region.wordOffset, samples: region.samples });
  }
  return { bindings, regions, byteLength: Math.max(4, words * 4) };
}

export interface FieldWebGpuInputs {
  /** Writes in place; only what changed reaches the GPU. */
  upload(layout: FieldInputLayout, custom: readonly FieldRawCustomInput[]): void;
  /** Borrowed read-only until the next upload or disposal. */
  buffer(): GPUBuffer | undefined;
  /** Reads the accepted inputs for a speculative program. Hover never starts custom code. */
  forPreview(layout: FieldInputLayout):
    | {
        bindings: readonly ResidentInputBinding[];
        buffer?: GPUBuffer;
        release?: () => void;
      }
    | undefined;
  dispose(): void;
  readonly stats: Readonly<{
    inputUploadBytes: number;
    paintUploadBytes: number;
    customUploadBytes: number;
    paintPackCount: number;
    liveBuffers: number;
    liveBufferBytes: number;
    nativeCpuSamples: 0;
  }>;
}

/** Concrete admitted-input lifetime: no CPU concatenation, field sampling or custom evaluation. */
export function createFieldWebGpuInputs(context: WebGpuContext): FieldWebGpuInputs {
  const device = context.device;
  const maxBytes = Math.min(
    context.capabilities.limits.maxBufferSize,
    context.capabilities.limits.maxStorageBufferBindingSize,
  );
  const owned = new Set<Buffer>();
  const stats = {
    inputUploadBytes: 0,
    paintUploadBytes: 0,
    customUploadBytes: 0,
    paintPackCount: 0,
    liveBuffers: 0,
    liveBufferBytes: 0,
    nativeCpuSamples: 0 as const,
  };
  let current: FieldInputLayout | undefined, resident: Buffer | undefined;
  let disposed = false,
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
    current = resident = undefined;
    detach();
  }
  detach = context.onDispose(() => {
    disposed = true;
    cleanup();
  });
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
    upload(layout, custom) {
      alive();
      context.assertIdle();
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
        if (
          raw.has(input.id) ||
          !(input.values instanceof Float32Array) ||
          !(input.values.buffer instanceof ArrayBuffer)
        ) {
          throw Error('Invalid or duplicate raw custom input');
        }
        raw.set(input.id, input);
      }
      let wordOffset = 0,
        customCount = 0;
      for (const region of copied.regions) {
        if (
          !Number.isSafeInteger(region.samples) ||
          region.samples < 2 ||
          region.samples > 1025 ||
          region.wordOffset !== wordOffset
        ) {
          throw Error('Invalid resident input region layout');
        }
        wordOffset += region.samples ** 2;
        if (region.kind === 'custom') {
          const input = raw.get(region.id);
          customCount++;
          if (!input || input.values.length !== region.samples ** 2) {
            throw Error('Missing or incorrectly sized raw custom input');
          }
        }
      }
      if (Math.max(4, wordOffset * 4) !== copied.byteLength || raw.size !== customCount) {
        throw Error('Resident input regions do not match supplied data');
      }
      if (!copied.regions.length) {
        drop(resident);
        resident = undefined;
      } else {
        const retained = resident?.options.size === copied.byteLength ? current : undefined;
        if (!retained) {
          drop(resident);
          resident = allocate(copied.byteLength);
        }
        for (const region of copied.regions) {
          const bytes = region.samples ** 2 * 4;
          if (region.kind === 'custom') {
            resident!.write(raw.get(region.id)!.values, region.wordOffset * 4);
            stats.inputUploadBytes += bytes;
            stats.customUploadBytes += bytes;
          } else if (
            !retained?.regions.some(
              (previous) => previous.wordOffset === region.wordOffset && sameRegion(region, previous),
            )
          ) {
            const values = Float32Array.from(region.values);
            if (values.length !== region.samples ** 2) {
              throw Error('Admitted paint layout changed');
            }
            resident!.write(values, region.wordOffset * 4);
            stats.paintPackCount++;
            stats.inputUploadBytes += bytes;
            stats.paintUploadBytes += bytes;
          }
        }
      }
      current = copied;
    },
    buffer() {
      alive();
      return resident?.gpu;
    },
    forPreview(layout) {
      alive();
      context.assertIdle();
      const sources = new Map(current?.regions.map((region) => [region.id, region]));
      if (!layout.regions.length) {
        return { bindings: layout.bindings };
      }
      const mapped = layout.regions.map((region) => {
        const source = sources.get(region.id);
        return source?.kind === region.kind && source.samples === region.samples ? source : undefined;
      });
      if (mapped.some((source, index) => !source && layout.regions[index].kind === 'custom')) {
        return undefined;
      }
      if (mapped.every((source) => source !== undefined)) {
        return {
          bindings: layout.bindings.map((binding, index) => ({
            ...binding,
            wordOffset: mapped[index]!.wordOffset,
          })),
          buffer: resident!.gpu,
        };
      }
      if (layout.byteLength > maxBytes) {
        throw Error('Preview inputs exceed actual device buffer/binding limits');
      }
      const scratch = allocate(layout.byteLength);
      try {
        const encoder = device.gpu.createCommandEncoder();
        layout.regions.forEach((region, index) => {
          const source = mapped[index];
          if (source) {
            encoder.copyBufferToBuffer(
              resident!.gpu,
              4 * source.wordOffset,
              scratch.gpu,
              4 * region.wordOffset,
              4 * region.samples ** 2,
            );
          } else if (region.kind === 'painted') {
            scratch.write(Float32Array.from(region.values), 4 * region.wordOffset);
          }
        });
        context.submit(encoder);
        return { bindings: layout.bindings, buffer: scratch.gpu, release: () => drop(scratch) };
      } catch (error) {
        drop(scratch);
        throw error;
      }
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
