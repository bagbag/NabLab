import type { Buffer } from 'vgpu/core';

import type { FieldObjectDefinition } from '../model/field-document';
import type { OrderedFieldProgram, ResidentInputBinding } from './field-plan';
import type { WebGpuContext } from './webgpu-context';

export type FieldInputRegion = Readonly<{
  id: string;
  wordOffset: number;
  samples: number;
  values: readonly number[];
}>;
export type FieldInputLayout = Readonly<{
  bindings: readonly ResidentInputBinding[];
  regions: readonly FieldInputRegion[];
  byteLength: number;
}>;

/** Metadata only. Each paint source has one resident region however many roots read it. */
export function describeFieldInputs(
  program: OrderedFieldProgram,
  index: ReadonlyMap<string, FieldObjectDefinition>,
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
    if (node.producer.kind !== 'painted') {
      throw Error(`Resident input family changed for '${node.id}'`);
    }
    const { samples, values } = node.producer;
    const region: FieldInputRegion = { id: node.id, wordOffset: words, samples, values };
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
  /** Checks layout and data, and reserves any new GPU buffer before publishing resident samples. */
  prepareUpload(layout: FieldInputLayout): Readonly<{ buffer?: GPUBuffer; upload(): void; release(): void }>;
  /** Writes in place; only what changed reaches the GPU. */
  upload(layout: FieldInputLayout): void;
  /** Borrowed read-only until the next upload or disposal. */
  buffer(): GPUBuffer | undefined;
  /** Reads the accepted inputs for a speculative program. */
  forPreview(
    layout: FieldInputLayout,
    preservePublished?: boolean,
  ): Readonly<{ bindings: readonly ResidentInputBinding[]; buffer?: GPUBuffer; release?: () => void }>;
  dispose(): void;
  readonly stats: Readonly<{
    inputUploadBytes: number;
    paintUploadBytes: number;
    paintPackCount: number;
    liveBuffers: number;
    liveBufferBytes: number;
    nativeCpuSamples: 0;
  }>;
}

/** Concrete admitted-input lifetime: no CPU concatenation or field sampling. */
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
    return a.samples === b.samples && a.values === b.values;
  }
  const prepareUpload: FieldWebGpuInputs['prepareUpload'] = (layout) => {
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
    let wordOffset = 0;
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
    }
    if (Math.max(4, wordOffset * 4) !== copied.byteLength) {
      throw Error('Resident input regions do not match the layout size');
    }
    const reuse = resident?.options.size === copied.byteLength;
    const writes = copied.regions.flatMap<{ region: FieldInputRegion; values: Float32Array<ArrayBuffer> }>(
      (region) => {
        if (
          reuse &&
          current?.regions.some(
            (previous) => previous.wordOffset === region.wordOffset && sameRegion(region, previous),
          )
        ) {
          return [];
        }
        const values = Float32Array.from(region.values);
        if (values.length !== region.samples ** 2) {
          throw Error('Admitted paint layout changed');
        }
        return [{ region, values }];
      },
    );
    let reserved = copied.regions.length && !reuse ? allocate(copied.byteLength) : undefined;
    // An edit of a heat scene leaves the live inputs out for one command. The buffer stays for the next step, which
    // would otherwise wait for the GPU to allocate it again.
    const target = copied.regions.length ? (reuse ? resident : reserved) : resident;
    return {
      ...(target ? { buffer: target.gpu } : {}),
      upload() {
        alive();
        for (const { region, values } of writes) {
          target!.write(values, region.wordOffset * 4);
          stats.inputUploadBytes += values.byteLength;
          stats.paintPackCount++;
          stats.paintUploadBytes += values.byteLength;
        }
        if (resident !== target) {
          drop(resident);
        }
        resident = target;
        current = copied;
        reserved = undefined;
      },
      release() {
        drop(reserved);
        reserved = undefined;
      },
    };
  };
  return {
    get stats() {
      return { ...stats };
    },
    prepareUpload,
    upload(layout) {
      const planned = prepareUpload(layout);
      try {
        planned.upload();
      } finally {
        planned.release();
      }
    },
    buffer() {
      alive();
      return resident?.gpu;
    },
    forPreview(layout, preservePublished = false) {
      alive();
      context.assertIdle();
      const sources = new Map(current?.regions.map((region) => [region.id, region]));
      if (!layout.regions.length) {
        return { bindings: layout.bindings, ...(preservePublished ? { buffer: resident?.gpu } : {}) };
      }
      const mapped = layout.regions.map((region) => {
        const source = sources.get(region.id);
        return source?.samples === region.samples ? source : undefined;
      });
      if (mapped.every((source) => source !== undefined)) {
        return {
          bindings: layout.bindings.map((binding, index) => ({
            ...binding,
            wordOffset: mapped[index]!.wordOffset,
          })),
          buffer: resident!.gpu,
        };
      }
      if (preservePublished) {
        // Existing thermal samples keep their accepted word addresses. Only missing Paint needs new words.
        let words = (resident?.options.size ?? 0) / 4;
        const offsets = layout.regions.map((region, index) => {
          if (mapped[index]) {
            return mapped[index]!.wordOffset;
          }
          const offset = words;
          words += region.samples ** 2;
          return offset;
        });
        if (words * 4 > maxBytes) {
          throw Error('Preview inputs exceed actual device buffer/binding limits');
        }
        const scratch = allocate(words * 4);
        try {
          if (resident) {
            const encoder = device.gpu.createCommandEncoder();
            encoder.copyBufferToBuffer(resident.gpu, 0, scratch.gpu, 0, resident.options.size);
            context.submit(encoder);
          }
          layout.regions.forEach((region, index) => {
            if (!mapped[index]) {
              scratch.write(Float32Array.from(region.values), 4 * offsets[index]);
            }
          });
          return {
            bindings: layout.bindings.map((binding, index) => ({ ...binding, wordOffset: offsets[index] })),
            buffer: scratch.gpu,
            release: () => drop(scratch),
          };
        } catch (error) {
          drop(scratch);
          throw error;
        }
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
          } else {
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
