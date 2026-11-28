import { compileJavaScript, type Formula } from '../field';
import type { FieldGeneration } from '../model/field-generation';

export type { FieldGeneration } from '../model/field-generation';

// x' = a*x + b*y + tx; y' = c*x + d*y + ty, in the source's local units.
type QueryTransform = readonly [a: number, b: number, tx: number, c: number, d: number, ty: number];

export type CustomInputDefinition = Readonly<{
  id: string;
  code: string;
  softness: number;
  worldToLocal: QueryTransform;
  buffer?: ArrayBuffer;
}>;

export type CustomInputRequest = Readonly<{
  id: number;
  generation: FieldGeneration;
  samples: number;
  time: number;
  inputs: readonly CustomInputDefinition[];
}>;

export type RawCustomInput = Readonly<{ id: string; values: Float32Array<ArrayBuffer> }>;
export type CustomInputResult = {
  kind: 'result';
  id: number;
  generation: FieldGeneration;
  inputs: readonly RawCustomInput[];
  elapsedMs: number;
};
export type CustomInputReply =
  | CustomInputResult
  | { kind: 'error'; id: number; generation: FieldGeneration; message: string };

const maxInputBytes = 64 * 1024 * 1024;
const maxCachedFunctions = 32;

function validateRequest(request: CustomInputRequest): void {
  if (!request || !Number.isSafeInteger(request.id) || request.id < 0) {
    throw new Error('Invalid custom request id');
  }
  if (
    !request.generation ||
    !Object.values(request.generation).every((value) => Number.isSafeInteger(value) && value >= 0) ||
    !['session', 'document', 'update'].every((key) => Object.hasOwn(request.generation, key))
  ) {
    throw new Error('Invalid custom field generation');
  }
  if (!Number.isSafeInteger(request.samples) || request.samples < 2 || request.samples > 1025) {
    throw new Error('Custom input requires 2–1025 samples per axis');
  }
  if (!Number.isFinite(request.time) || request.time < 0) {
    throw new Error('Custom input time must be finite and nonnegative');
  }
  if (
    !Array.isArray(request.inputs) ||
    request.inputs.length > 32 ||
    request.inputs.length * request.samples * request.samples * Float32Array.BYTES_PER_ELEMENT > maxInputBytes
  ) {
    throw new Error('Custom input exceeds the 64 MiB request budget');
  }
  const ids = new Set<string>();
  const buffers = new Set<ArrayBuffer>();
  for (const input of request.inputs) {
    if (!input || typeof input.id !== 'string' || !input.id || ids.has(input.id)) {
      throw new Error('Duplicate or invalid custom input id');
    }
    ids.add(input.id);
    if (typeof input.code !== 'string' || !input.code.trim()) {
      throw new Error(`Custom input '${input.id}' requires code`);
    }
    if (!Number.isFinite(input.softness) || input.softness <= 0) {
      throw new Error(`Custom input '${input.id}' requires positive softness`);
    }
    if (
      !Array.isArray(input.worldToLocal) ||
      input.worldToLocal.length !== 6 ||
      !Array.from(input.worldToLocal).every(Number.isFinite)
    ) {
      throw new Error(`Custom input '${input.id}' requires a finite query transform`);
    }
    if (input.buffer !== undefined) {
      if (
        !(input.buffer instanceof ArrayBuffer) ||
        input.buffer.byteLength !== request.samples * request.samples * Float32Array.BYTES_PER_ELEMENT ||
        buffers.has(input.buffer)
      ) {
        throw new Error(`Custom input '${input.id}' has an invalid or shared recycle buffer`);
      }
      buffers.add(input.buffer);
    }
  }
}

/** Call only in disposable custom execution: compilation itself can run arbitrary code. */
export function createCustomInputProcessor() {
  const cache = new Map<string, Formula>();
  const compile = (code: string): Formula => {
    let evaluate = cache.get(code);
    if (evaluate) {
      cache.delete(code);
    } else {
      evaluate = compileJavaScript(code);
    }
    cache.set(code, evaluate);
    if (cache.size > maxCachedFunctions) {
      cache.delete(cache.keys().next().value!);
    }
    return evaluate;
  };
  return {
    sample(
      request: CustomInputRequest,
      onInputStarted?: (id: string) => void,
      onInputFinished?: (id: string) => void,
    ): CustomInputResult {
      const started = performance.now();
      validateRequest(request);
      const inputs: RawCustomInput[] = [];
      for (const input of request.inputs) {
        onInputStarted?.(input.id);
        try {
          const evaluate = compile(input.code);
          const values = input.buffer
            ? new Float32Array(input.buffer)
            : new Float32Array(request.samples * request.samples);
          const [a, b, tx, c, d, ty] = input.worldToLocal;
          let index = 0;
          for (let row = 0; row < request.samples; row++) {
            const y = row / (request.samples - 1);
            for (let column = 0; column < request.samples; column++) {
              const x = column / (request.samples - 1);
              const value = evaluate(a * x + b * y + tx, c * x + d * y + ty, request.time, input.softness);
              // Raw values are not contributions: the GPU applies gain/offset and their limit.
              if (!Number.isFinite(Math.fround(value))) {
                throw new Error('Raw value is not finite Float32');
              }
              values[index++] = value;
            }
          }
          inputs.push({ id: input.id, values });
          onInputFinished?.(input.id);
        } catch (error) {
          throw new Error(
            `Custom input '${input.id}': ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
      }
      return {
        kind: 'result',
        id: request.id,
        generation: request.generation,
        inputs,
        elapsedMs: performance.now() - started,
      };
    },
    dispose(): void {
      cache.clear();
    },
  };
}
