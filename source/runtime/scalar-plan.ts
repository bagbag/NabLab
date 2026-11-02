import { type ScalarDocument, type ScalarObjectDefinition, validateScalarDocument } from '../model/scalar-document';
import { scalarWorldFrames, type ScalarRuntimeState } from './scalar-state';
import type { CustomInputDefinition, QueryTransform } from './custom-input';
import type { CombineMethod } from '../field';

/** Execution-worker lowering, independent of the graphics API. */
export type ScalarGpuMethod = CombineMethod;
/** Every enabled instruction contributes gain*(raw+offset); its result must be finite and |value|<=1e6. */
type Modifier = { readonly id: string; readonly gain: number; readonly offset: number };
export type ScalarGpuInstruction = Modifier & (
  // [a,b,tx,c,d,ty]: local=(a*x+b*y+tx,c*x+d*y+ty). Raw Gaussian exp(-dot(local,local)).
  | { readonly kind: 'gaussian'; readonly inverse: readonly [number,number,number,number,number,number] }
  | { readonly kind: 'input'; readonly input: number }
  | { readonly kind: 'constant'; readonly value: number }
  | { readonly kind: 'reduce'; readonly method: ScalarGpuMethod; readonly operands: readonly number[] });
export type ScalarGpuPlan = { readonly instructions: readonly ScalarGpuInstruction[]; readonly result: number };

export type ScalarPlanLimits = Readonly<{ maxGrid: number; maxInstructions: number; maxInputs: number }>;
const methods:readonly string[]=['sum','subtract','mean','max','min','product','rss'];

export function validateScalarGpuPlan(plan:ScalarGpuPlan, n:number, inputs:readonly Float32Array[], capabilities:ScalarPlanLimits) {
  if (!Number.isInteger(n) || n < 2 || n > capabilities.maxGrid) throw Error(`Grid must be 2–${capabilities.maxGrid}`);
  if (!plan || !Array.isArray(plan.instructions) || !plan.instructions.length || plan.instructions.length > capabilities.maxInstructions) {
    throw Error(`Plan requires 1–${capabilities.maxInstructions} instructions`);
  }
  const ids = new Set<string>();
  let edges = 0;
  const finite = (v:unknown) => typeof v === 'number' && Number.isFinite(v) && Number.isFinite(Math.fround(v));
  Array.from(plan.instructions).forEach((v,i) => {
    if (!v || typeof v.id !== 'string' || !v.id || ids.has(v.id)) throw Error('Plan ids must be unique nonempty strings');
    ids.add(v.id);
    if (!finite(v.gain) || !finite(v.offset)) throw Error('Modifier parameters must be finite Float32');
    switch (v.kind) {
      case 'gaussian':
        if (!Array.isArray(v.inverse) || v.inverse.length !== 6 || !Array.from(v.inverse).every(finite)) {
          throw Error('Gaussian inverse must contain six finite Float32 parameters');
        }
        break;
      case 'constant':
        if (!finite(v.value)) throw Error('Constant must be finite Float32');
        break;
      case 'input':
        if (!Number.isInteger(v.input) || v.input < 0 || v.input >= capabilities.maxInputs
            || !inputs[v.input] || !(inputs[v.input] instanceof Float32Array) || inputs[v.input].length !== n*n) {
          throw Error('Input binding requires an n*n Float32Array within the device input cap');
        }
        break;
      case 'reduce':
        if (!methods.includes(v.method) || !Array.isArray(v.operands)
            || !Array.from(v.operands).every(j => typeof j === 'number' && Number.isInteger(j) && j >= 0 && j < i)
            || (edges += v.operands.length) > 1024) {
          throw Error('Reduction requires known method, ordered earlier references, and at most 1024 total operands');
        }
        break;
      default: throw Error('Unknown GPU instruction');
    }
  });
  if (!Number.isInteger(plan.result) || plan.result < 0 || plan.result >= plan.instructions.length) throw Error('Invalid result reference');
  const bindings = [...new Set(plan.instructions.flatMap(v => v.kind === 'input' ? [v.input] : []))];
  for (const i of bindings) {
    for (const value of inputs[i]) if (!Number.isFinite(value)) throw Error('Raw input must contain finite Float32 samples');
  }
  return bindings;
}

export type LoweredScalarField = Readonly<{
  plan: ScalarGpuPlan;
  custom: readonly CustomInputDefinition[];
  inputBindings: readonly ({ kind: 'custom'; id: string } | { kind: 'painted'; values: Float32Array<ArrayBuffer> })[];
}>;

export function lowerScalarDocument(document: ScalarDocument, state: ScalarRuntimeState): LoweredScalarField {
  validateScalarDocument(document);
  const frames = scalarWorldFrames(document, state);
  const instructions: ScalarGpuInstruction[] = [];
  const inputBindings: LoweredScalarField['inputBindings'][number][] = [];
  const custom: CustomInputDefinition[] = [];
  const outputs = new Map<string, number>();
  const constant = (id: string): number => {
    const index = instructions.length;
    instructions.push({ kind: 'constant', id, value: 0, gain: 1, offset: 0 });
    outputs.set(id, index);
    return index;
  };
  const visit = (node: ScalarObjectDefinition, active: boolean): number | null => {
    active = active && node.enabled;
    if (!active) return constant(node.id);
    let instruction: ScalarGpuInstruction;
    if (node.kind === 'group') {
      const operands: number[] = [];
      for (let index = 0; index < node.children.length; index++) {
        const child = node.children[index];
        if (child.enabled) {
          const value = visit(child, active);
          if (value !== null) operands.push(value);
        } else if (node.aggregate?.method === 'subtract' && index === 0) operands.push(constant(child.id));
      }
      if (!node.aggregate) return null;
      instruction = { kind: 'reduce', id: node.id, method: node.aggregate.method, operands, gain: node.aggregate.gain, offset: node.aggregate.offset };
    } else {
      const frame = frames.get(node.id)!;
      const cosine = Math.cos(frame.rotation) / frame.size, sine = Math.sin(frame.rotation) / frame.size;
      const inverse: QueryTransform = [cosine, sine, -cosine * frame.x - sine * frame.y, -sine, cosine, sine * frame.x - cosine * frame.y];
      if (node.producer.kind === 'influence' && node.producer.formula === 'blob') {
        instruction = { kind: 'gaussian', id: node.id, inverse, gain: node.gain, offset: node.offset };
      } else {
        const input = inputBindings.length;
        instruction = { kind: 'input', id: node.id, input, gain: node.gain, offset: node.offset };
        if (node.producer.kind === 'influence') {
          if (node.producer.formula !== 'custom') throw new Error(`GPU transition build does not yet support '${node.producer.formula}' on '${node.name}'`);
          custom.push({ id: node.id, code: node.producer.code, softness: node.producer.softness, worldToLocal: inverse });
          inputBindings.push({ kind: 'custom', id: node.id });
        } else {
          if (frame.x !== .5 || frame.y !== .5 || frame.size !== 1 || frame.rotation !== 0) throw new Error('GPU transition build supports the painted field in its original identity frame');
          const values = new Float32Array(document.samples ** 2), n = node.producer.samples, data = node.producer.values;
          for (let row = 0; row < document.samples; row++) for (let column = 0; column < document.samples; column++) {
            const x = column / (document.samples - 1) * (n - 1), y = row / (document.samples - 1) * (n - 1);
            const ix = Math.min(n - 2, Math.floor(x)), iy = Math.min(n - 2, Math.floor(y)), u = x - ix, v = y - iy;
            values[row * document.samples + column] = (data[iy * n + ix] * (1 - u) + data[iy * n + ix + 1] * u) * (1 - v)
              + (data[(iy + 1) * n + ix] * (1 - u) + data[(iy + 1) * n + ix + 1] * u) * v;
          }
          inputBindings.push({ kind: 'painted', values });
        }
      }
    }
    const index = instructions.length;
    instructions.push(instruction);
    outputs.set(node.id, index);
    return index;
  };
  visit(document.root, true);
  const result = outputs.get(document.selectedField.object);
  if (result === undefined) {
    // An output hidden by a disabled ancestor is identically zero, without evaluating its code.
    return { plan: { instructions: [...instructions, { kind: 'constant', id: document.selectedField.object, value: 0, gain: 1, offset: 0 }], result: instructions.length }, custom, inputBindings };
  }
  return { plan: { instructions, result }, custom, inputBindings };
}
