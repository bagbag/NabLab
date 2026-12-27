import { blendProfiles } from '../fields/shape-field';
import { maxMirrors } from '../model/symmetry';
import type { FieldProgramInstruction, OrderedOperand } from './field-plan';

/**
 * Mirror images in the generated field code (docs/architecture.md#symmetry). A leaf's twin under an image (M, s) is s
 * times the leaf at the pulled-back point c + Mᵀ(world − c); vectors turn as s·M·v. The table sits at the end of the
 * parameter words at a fixed capacity: word `table` is the image count, then [a, b, c, d, s] per image, element 0
 * the identity. Count and sign edits change words only.
 */
export const mirrorImageCapacity = 2 * maxMirrors;
export const mirrorImageWords = 5;

export const mirrorWgsl = /* wgsl */ `
fn fp_image_at(world:vec2<f32>,table:u32,k:u32)->vec2<f32> {
  if(k==0u) { return world; }
  let r=table+1u+${mirrorImageWords}u*k; let d=world-vec2<f32>(0.5);
  return vec2<f32>(0.5)+vec2<f32>(fp_f(r)*d.x+fp_f(r+2u)*d.y,fp_f(r+1u)*d.x+fp_f(r+3u)*d.y);
}
fn fp_image_sign(table:u32,k:u32)->f32 { return fp_f(table+1u+${mirrorImageWords}u*k+4u); }
// s·M·v for a vector at image k.
fn fp_image_turn(v:vec2<f32>,table:u32,k:u32)->vec2<f32> {
  let r=table+1u+${mirrorImageWords}u*k;
  return fp_f(r+4u)*vec2<f32>(fp_f(r)*v.x+fp_f(r+1u)*v.y,fp_f(r+2u)*v.x+fp_f(r+3u)*v.y);
}
fn fp_scale(v:FpValue,s:f32)->FpValue { return FpValue(v.components*s,v.valid,v.margin); }
fn fp_turn(v:FpValue,table:u32,k:u32)->FpValue { return FpValue(fp_image_turn(v.components,table,k),v.valid,v.margin); }
`;

export type MirrorLeaf = Extract<
  FieldProgramInstruction,
  { kind: 'native-scalar' | 'shape' | 'resident-input' | 'vector' | 'complex' }
>;
export const isMirrorLeaf = (instruction: FieldProgramInstruction): instruction is MirrorLeaf =>
  instruction.kind === 'native-scalar' ||
  instruction.kind === 'shape' ||
  instruction.kind === 'resident-input' ||
  instruction.kind === 'vector' ||
  instruction.kind === 'complex';

/** A scalar selection that projects the leaf (density, phase, signed amplitude, speed) before the group reads it. */
const isProjected = (operand: OrderedOperand): boolean =>
  operand.selection.kind === 'scalar' &&
  (operand.selection.output === 'amplitude' || operand.selection.output === 'velocity');

/**
 * Twins add in the leaf's own kind, before any projection, when the operand is projected or its parent sums
 * densities (fx-khn19); other operands fold by the parent's method.
 */
export const addsInKind = (parent: FieldProgramInstruction, operand: OrderedOperand): boolean =>
  parent.kind === 'incoherent-density-reducer' ||
  parent.kind === 'velocity-sum-reducer' ||
  isProjected(operand);

/** A reducer operand that takes twins: a leaf read by a scalar, coherent-amplitude or incoherent-density group. */
function takesTwins(
  parent: FieldProgramInstruction,
  operand: OrderedOperand,
  instructions: readonly FieldProgramInstruction[],
): boolean {
  if (parent.kind === 'shape-influence' && instructions[operand.instruction].kind === 'shape') {
    return true;
  }
  return (
    (parent.kind === 'scalar-reducer' ||
      parent.kind === 'coherent-amplitude-reducer' ||
      parent.kind === 'incoherent-density-reducer' ||
      parent.kind === 'velocity-sum-reducer') &&
    isMirrorLeaf(instructions[operand.instruction])
  );
}

/**
 * `twinned`: leaves a reducer joins with their twins (the reducer emits their partial). `alone`: leaves something
 * else reads untwinned, a grid's mask or a projection.
 */
export function mirrorUse(
  instructions: readonly FieldProgramInstruction[],
  needed: ReadonlySet<number>,
): Readonly<{ twinned: ReadonlySet<number>; alone: ReadonlySet<number> }> {
  const twinned = new Set<number>(),
    alone = new Set<number>();
  instructions.forEach((parent, i) => {
    if (needed.has(i) && 'operands' in parent) {
      for (const operand of parent.operands) {
        if (isMirrorLeaf(instructions[operand.instruction])) {
          (takesTwins(parent, operand, instructions) ? twinned : alone).add(operand.instruction);
        }
      }
    }
  });
  return { twinned, alone };
}

/** Whether the parent's method folds twins by adding; then a leaf read on its own (already summed) is the partial. */
export function addsTwins(parent: FieldProgramInstruction, operand: OrderedOperand): boolean {
  return (
    addsInKind(parent, operand) ||
    parent.kind === 'coherent-amplitude-reducer' ||
    (parent.kind === 'scalar-reducer' &&
      (parent.method === 'sum' ||
        parent.method === 'mean' ||
        parent.method === 'subtract' ||
        parent.method === 'saturate'))
  );
}

/** Folds twin `b` into partial `a` by the parent's method, whose parameter words start at `base`. */
export function partialFold(parent: FieldProgramInstruction, base: number, a: string, b: string): string {
  if (parent.kind !== 'scalar-reducer') {
    return `fp_add(${a},${b})`;
  }
  const pair = (value: string) =>
    `FpValue(vec2<f32>(${value},0.0),${a}.valid&${b}.valid,max(${a}.margin,${b}.margin))`;
  const smooth = (kernel: 'sf_smin' | 'sf_smax') =>
    pair(
      `${kernel}(${a}.components.x,${b}.components.x,fp_f(${base + 2}u),${blendProfiles.indexOf(parent.profile!)}u)`,
    );
  switch (parent.method) {
    case 'product':
      return `fp_product(${a},${b})`;
    case 'rss':
      return `fp_magnitude(FpValue(vec2<f32>(${a}.components.x,${b}.components.x),${a}.valid&${b}.valid,max(${a}.margin,${b}.margin)))`;
    case 'strongest':
      return pair(
        `select(${a}.components.x,${b}.components.x,abs(${b}.components.x)>abs(${a}.components.x))`,
      );
    case 'max':
    case 'min':
      return parent.profile === undefined
        ? pair(`${parent.method}(${a}.components.x,${b}.components.x)`)
        : smooth(parent.method === 'max' ? 'sf_smax' : 'sf_smin');
    // A cut operand's copies unite before the cut takes the rest away.
    case 'union':
    case 'cut':
      return smooth('sf_smax');
    case 'intersection':
      return smooth('sf_smin');
    default:
      return `fp_add(${a},${b})`;
  }
}

/** The leaf's own sum over its twins: distances unite (plain max), every other kind adds. */
export function directFold(leaf: MirrorLeaf, a: string, b: string): string {
  return leaf.kind === 'shape'
    ? `FpValue(vec2<f32>(max(${a}.components.x,${b}.components.x),0.0),${a}.valid&${b}.valid,max(${a}.margin,${b}.margin))`
    : `fp_add(${a},${b})`;
}

/**
 * The number of images is written into the loop: with a bound read at run time, or a `break` at one, the compiler does
 * not unroll it, and Kaleido Droplets takes nearly twice the time. Another number of lines so compiles anew.
 * Declares `acc`, the leaf folded over its twins. A twin with no value at its pulled-back point (outside Paint
 * or grid extents) is left out, so the partial has a value wherever any twin does. Distances take sign +1
 * (fx-2wk9l), and so does every leaf when `unsigned` (a grid's medium inputs).
 */
export function twinLines(
  leaf: MirrorLeaf,
  { table, images, unsigned }: Readonly<{ table: number; images: number; unsigned?: boolean }>,
  acc: string,
  fold: (a: string, b: string) => string,
  leafLines: (at: string, value: string, position: string) => string[],
): string[] {
  const k = `k${acc}`,
    l = `l${acc}`,
    x = `x${acc}`;
  const twin =
    leaf.kind === 'vector'
      ? unsigned
        ? `fp_scale(fp_turn(${l},${table}u,${k}),fp_image_sign(${table}u,${k}))`
        : `fp_turn(${l},${table}u,${k})`
      : leaf.kind === 'shape' || unsigned
        ? l
        : `fp_scale(${l},fp_image_sign(${table}u,${k}))`;
  return [
    `var ${acc}=fp_unavailable();`,
    `for(var ${k}=0u;${k}<${images}u;${k}++) {`,
    ...leafLines(`fp_image_at(world,${table}u,${k})`, l, `q${acc}`),
    `let ${x}=${twin};`,
    `if(${x}.valid!=0u) { if(${acc}.valid==0u) { ${acc}=${x}; } else { ${acc}=${fold(acc, x)}; } }`,
    '}',
  ];
}
