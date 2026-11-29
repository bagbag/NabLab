import { composeCompositionFrames, inverseCompositionFrame, type CompositionFrame } from '../composition';
import type { GridFieldObject } from '../model/field-document';
import type { GridDefinition } from '../model/grid-field';
import { captureFieldBound, type PreparedFieldProgram, type PreparedHeatBasis } from './field-plan';
import type { FieldInputLayout, FieldInputRegion, FieldRawCustomInput } from './field-webgpu-inputs';
import { gridHeatFootprint, type GridAdapter, type HeatFootprint } from './grid-webgpu';

type HeatRole = 'conductivity' | 'held';
const heatRoles: readonly HeatRole[] = ['conductivity', 'held'];

type AppliedSource = Readonly<{
  program: PreparedFieldProgram;
  regions: readonly FieldInputRegion[];
  custom: readonly FieldRawCustomInput[];
}>;
export type ThermalBasis = Readonly<{
  parent: CompositionFrame;
  footprint: HeatFootprint;
  inputs: GridDefinition['inputs'];
  sources: Readonly<Partial<Record<HeatRole, AppliedSource>>>;
}>;

export type ThermalPlan = Readonly<{
  node: GridFieldObject;
  keep?: ThermalBasis;
  parent: CompositionFrame;
  footprint: HeatFootprint;
  apply: boolean;
  remap: boolean;
}>;

export function thermalPlan(
  node: GridFieldObject,
  world: CompositionFrame,
  grid: GridAdapter | undefined,
  previous: ThermalBasis | undefined,
  seconds: number,
  running: boolean,
  restart: boolean,
): ThermalPlan | undefined {
  const parent = composeCompositionFrames(world, inverseCompositionFrame(node.frame));
  if (!grid) {
    return running
      ? { node, parent, footprint: gridHeatFootprint(node), apply: true, remap: false }
      : undefined;
  }
  const { apply, remap, footprint } = grid.planHeat(node, seconds, running, restart);
  return footprint ? { node, keep: previous, parent, footprint, apply, remap } : undefined;
}

export function planThermalInputs(
  prepared: PreparedFieldProgram,
  live: FieldInputLayout,
  plans: readonly ThermalPlan[],
) {
  const regions = [...live.regions],
    custom: FieldRawCustomInput[] = [],
    heat = new Map<string, PreparedHeatBasis>(),
    readdressed = new Map<AppliedSource, PreparedFieldProgram>(),
    relocated = new Map<FieldInputRegion, FieldInputRegion>();
  const ids = new Set(regions.map(({ id }) => id));
  let words = regions.reduce((size, region) => size + region.samples ** 2, 0);
  function address(source: AppliedSource): PreparedFieldProgram {
    const existing = readdressed.get(source);
    if (existing) {
      return existing;
    }
    const residentInputs = source.program.residentInputs.map((input) => {
      const region = source.regions.find(({ id }) => id === input.id)!;
      let target = relocated.get(region);
      if (!target && region.kind === 'painted') {
        target = regions.find(
          (current) =>
            current.kind === 'painted' &&
            current.samples === region.samples &&
            current.values === region.values,
        );
      }
      if (!target) {
        let id = `@heat:${region.id}`;
        while (ids.has(id)) {
          id = `@${id}`;
        }
        ids.add(id);
        if (region.kind === 'custom') {
          const values = source.custom.find((sample) => sample.id === region.id)!.values;
          target = { ...region, id, wordOffset: words, retained: values };
          custom.push({ id, values });
        } else {
          target = { ...region, id, wordOffset: words };
        }
        regions.push(target);
        words += region.samples ** 2;
      }
      relocated.set(region, target);
      return { ...input, wordOffset: target.wordOffset };
    });
    const snapshot = { ...source.program, residentInputs };
    readdressed.set(source, snapshot);
    return snapshot;
  }
  for (const plan of plans) {
    const { node, keep, parent, footprint } = plan;
    const bindings = plan.apply ? node.grid.inputs : keep?.inputs;
    const sourceOf = (role: HeatRole) => {
      if (plan.apply) {
        const object = bindings?.[role]?.object;
        return prepared.program.bound.some((entry) => entry.object === object) ? object : undefined;
      }
      const source = keep?.sources[role];
      return source && address(source);
    };
    const held = sourceOf('held');
    const conductivity = sourceOf('conductivity');
    if (!held && !conductivity) {
      continue;
    }
    const mapping = bindings?.held?.mapping;
    heat.set(node.id, {
      ...(held ? { held: { source: held, level: mapping!.level, scale: mapping!.scale } } : {}),
      ...(conductivity ? { conductivity } : {}),
      currentParent: parent,
      appliedParent: plan.apply ? parent : keep!.parent,
      footprint,
    });
  }
  return {
    layout: { ...live, regions, byteLength: Math.max(4, words * 4) },
    custom,
    program: heat.size ? { ...prepared, heat } : prepared,
  };
}

export function acceptThermalInputs(
  prepared: PreparedFieldProgram,
  layout: FieldInputLayout,
  raw: readonly FieldRawCustomInput[],
  plans: readonly ThermalPlan[],
): Map<string, ThermalBasis> {
  const captured = new Map<string, AppliedSource | undefined>();
  const copies = new Map<FieldRawCustomInput, FieldRawCustomInput>();
  const copy = (input: FieldRawCustomInput) => {
    let owned = copies.get(input);
    if (!owned) {
      // The supervisor reuses and transfers the original reply after this command.
      owned = { id: input.id, values: input.values.slice() };
      copies.set(input, owned);
    }
    return owned;
  };
  const result = new Map<string, ThermalBasis>();
  function capture(id: string): AppliedSource | undefined {
    if (!captured.has(id)) {
      const program = captureFieldBound(prepared, id);
      if (program) {
        const used = new Set(program.residentInputs.map((input) => input.id));
        captured.set(id, {
          program,
          regions: layout.regions.filter((region) => used.has(region.id)),
          custom: raw.filter((input) => used.has(input.id)).map(copy),
        });
      } else {
        captured.set(id, undefined);
      }
    }
    return captured.get(id);
  }
  for (const plan of plans) {
    const { node, keep, parent, footprint } = plan;
    if (!plan.apply) {
      if (keep) {
        result.set(node.id, { ...keep, footprint });
      }
      continue;
    }
    const sources: Partial<Record<HeatRole, AppliedSource>> = {};
    for (const role of heatRoles) {
      const binding = node.grid.inputs[role];
      const source = binding && capture(binding.object);
      if (source) {
        sources[role] = source;
      }
    }
    if (sources.held || sources.conductivity) {
      const { conductivity, held } = node.grid.inputs;
      result.set(node.id, { parent, footprint, inputs: { conductivity, held }, sources });
    }
  }
  return result;
}
