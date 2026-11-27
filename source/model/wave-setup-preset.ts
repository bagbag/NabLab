import { validateEmitterProducer, type EmitterProducer } from './complex-field';
import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import { emitterTiming, openSpaceSpeed } from './emitter';
import {
  drivingEmitters,
  livingGrids,
  type FieldDocument,
  type FieldObjectDefinition,
  type GridFieldObject,
} from './field-document';
import type { FieldEditOperation } from './field-edits';
import { gridNeededSize, gridUnitsOf, gridUnitsPresets, gridUnitsRows, type GridUnits } from './grid-field';

export function waveOverviewGrid(
  document: FieldDocument,
  living: string,
  subject: string,
): GridFieldObject | undefined {
  const grids = livingGrids(document, living)
    .filter(({ running, node }) => running && node.grid.solver === 'wave')
    .map(({ node }) => node);
  const direct = grids.find(({ id }) => id === subject);
  if (direct) {
    return direct;
  }
  const fromSubject = new Set(drivingEmitters(document.root, subject).map(({ id }) => id));
  const driven = grids.filter(({ grid }) => {
    const bound = grid.inputs.emitters?.object;
    return bound === subject || drivingEmitters(document.root, bound).some(({ id }) => fromSubject.has(id));
  });
  return driven.length === 1 ? driven[0] : undefined;
}

function boundScalar(root: FieldObjectDefinition, id: string) {
  const visit = (
    node: FieldObjectDefinition,
  ): Extract<FieldObjectDefinition, { kind: 'field' }> | undefined => {
    if (!node.enabled) {
      return;
    }
    if (node.kind === 'field' && node.id === id && node.producer.kind !== 'painted') {
      return node;
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const found = visit(child);
        if (found) {
          return found;
        }
      }
    }
  };
  return visit(root);
}

/** The same emitter rules as the full Inspector, including the carrier constraints for chirps and bursts. */
export function waveFrequencyRefusal(producer: EmitterProducer, frequency: number): string | undefined {
  try {
    validateEmitterProducer({ ...producer, frequency });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function waveSetupOverview(root: FieldObjectDefinition, grid: GridFieldObject, selected?: string) {
  const emitters = drivingEmitters(root, grid.grid.inputs.emitters?.object);
  const emitter =
    emitters.find(({ id }) => id === selected) ?? (emitters.length === 1 ? emitters[0] : undefined);
  const lossBinding = grid.grid.inputs.loss;
  const loss = lossBinding && boundScalar(root, lossBinding.object);
  const units = gridUnitsOf(grid.grid);
  const needed = gridNeededSize(emitters.map(({ producer }) => producer));
  const choiceFor = (
    preset: (typeof handoff.types.waves.setups)[number],
    target: typeof emitter,
    missingApplied = false,
  ) => {
    const id = `waves/${preset.id}`;
    const picked = preset.set.units as GridUnits;
    if (!gridUnitsPresets.includes(picked)) {
      throw Error(`Unknown Wave units in ${id}`);
    }
    const written = preset.set['@emitter.frequency'];
    const { units: _units, ...unchanged } = grid.grid;
    const next = picked === 'radio' ? unchanged : { ...unchanged, units: picked };
    const choice = { id, label: preset.label, hint: preset.hint };
    if (written && !target) {
      return {
        ...choice,
        reason: missingApplied
          ? 'The original emitter no longer drives this grid.'
          : emitters.length > 1
            ? 'Select one of this grid’s enabled emitters.'
            : 'Bind an enabled emitter to this Wave grid.',
      };
    }
    const display = gridUnitsRows[picked];
    const frequency = written ? Number(written.split(' ')[0]) / display.frequencyScale : undefined;
    if (written && (!written.endsWith(` ${display.frequency}`) || !Number.isFinite(frequency))) {
      throw Error(`Invalid Wave frequency in ${id}`);
    }
    if (frequency !== undefined && target) {
      const reason = waveFrequencyRefusal(target.producer, frequency);
      if (reason) {
        return { ...choice, reason };
      }
    }
    const edits: FieldEditOperation[] = [{ kind: 'replace-grid', target: grid.id, grid: next }];
    const differences: string[] = [];
    if ((grid.grid.units ?? 'radio') !== picked) {
      differences.push(`Units ${gridUnitsRows[picked].label} → ${units.label}`);
    }
    if (frequency !== undefined && target) {
      edits.push({ kind: 'patch-emitter-frequency', target: target.id, frequency });
      if (frequency !== target.producer.frequency) {
        differences.push(`Frequency differs on ${target.name}`);
      }
    }
    const appliedEmitter = frequency === undefined ? undefined : target?.id;
    edits.push({
      kind: 'set-setup-preset',
      target: grid.id,
      preset: id,
      ...(appliedEmitter && { boundTarget: appliedEmitter }),
    });
    return {
      ...choice,
      emitter: appliedEmitter,
      emitterName: appliedEmitter ? target?.name : undefined,
      edits,
      differences,
      edited: differences.length > 0,
    };
  };
  const wavelength = emitter && (2 * Math.PI * openSpaceSpeed) / emitterTiming(emitter.producer).omega;
  const asserted = handoff.types.waves.setups.find(({ id }) => `waves/${id}` === grid.setupPresetId);
  const appliedEmitter = emitters.find(({ id }) => id === grid.setupBoundTargetId);
  const applied = asserted && choiceFor(asserted, appliedEmitter, grid.setupBoundTargetId !== undefined);
  return {
    grid,
    units,
    choices: handoff.types.waves.setups.map((preset) => choiceFor(preset, emitter)),
    applied,
    emitter,
    emitters,
    loss,
    wavelength,
    needed,
  };
}
