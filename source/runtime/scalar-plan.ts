import { type ScalarDocument, type ScalarObjectDefinition, validateScalarDocument } from '../model/scalar-document';
import { scalarWorldFrames, type ScalarRuntimeState } from './scalar-state';
import type { CustomInputDefinition, QueryTransform } from './custom-input';
import type { ScalarGpuInstruction, ScalarGpuPlan } from './scalar-gpu';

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
