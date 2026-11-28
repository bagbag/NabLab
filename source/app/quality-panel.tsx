import { useEffect, useState } from 'preact/hooks';

import type { Supersampling } from '../display';
import { MIN_ANALYSIS_CELL_BUDGET } from '../model/analysis-lattice';
import type { EmitterProducer } from '../model/complex-field';
import { maxEmitterDetail } from '../model/complex-field';
import { sliceRateOf, sliceRateRange, type FieldObjectDefinition } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import { gridSolverRows, type GridDefinition, type GridSetting } from '../model/grid-field';
import {
  qualityDisplay,
  qualityEmitter,
  qualityGrid,
  qualityLabel,
  qualityPresetNames,
  qualityPresets,
  qualityScenePreset,
  qualityTable,
  type QualityPreset,
  type QualityScope,
} from '../model/quality';
import { group, Numeric, option, select } from './control-fields';
import { DrawerMore } from './drawer-block';
import type { MainController } from './main-controller';

/**
 * Every quality setting with the Fast, Default and Accurate presets (docs/architecture.md#quality). A preset
 * or a value here edits scene values and this browser's analysis budget and supersampling.
 */
export function QualityPanel({
  controller,
  nodes,
  onIntent,
  disabled = false,
}: {
  controller: MainController;
  /** Every object of the shown branch. */
  nodes: readonly FieldObjectDefinition[];
  /** Called before each scene edit, so a shared link follows it. */
  onIntent: () => void;
  disabled?: boolean;
}) {
  const display = controller.display.value,
    maxAnalysisCells = controller.maxAnalysisCells.value,
    // Painted has no motion, and a structural edit needs Living: the rate is not offered or set there.
    moving = controller.workspace.value.experiments.active === 'living',
    sliceRate = sliceRateOf(controller.document.value);
  const grids = nodes.flatMap((node) => (node.kind === 'grid' ? [node] : []));
  const emitters = nodes.flatMap((node) =>
    node.kind === 'complex-field' && node.producer.kind === 'emitter'
      ? [{ id: node.id, producer: node.producer }]
      : [],
  );
  const scope: QualityScope = {
    grids: grids.map((node) => node.grid),
    emitters: emitters.map((node) => node.producer),
    ...(moving ? { sliceRate } : {}),
    display,
    maxAnalysisCells,
  };
  const mode = controller.workspace.value.modes[controller.workspace.value.experiments.active];
  const sceneKey = `${controller.workspace.value.experiments.active}:${JSON.stringify(mode.provenance)}:${controller.document.value.root.id}`;
  const [baseline, setBaseline] = useState<QualityPreset>(() => qualityScenePreset(scope));
  useEffect(() => setBaseline(qualityScenePreset(scope)), [sceneKey]);
  const label = qualityLabel(scope, baseline);
  const editedOption = `edited:${baseline}`;
  // One Undo step for the scene part; objects already at their value are left out.
  const editScene = (
    grid: (definition: GridDefinition) => GridDefinition,
    emitter: (producer: EmitterProducer) => EmitterProducer,
    name: string,
    rate = sliceRate,
  ) => {
    const operations: FieldEditOperation[] = [
      ...(rate === sliceRate ? [] : [{ kind: 'set-slice-rate', rate } as const]),
      ...grids.flatMap((node): FieldEditOperation[] => {
        const next = grid(node.grid);
        return JSON.stringify(next) === JSON.stringify(node.grid)
          ? []
          : [{ kind: 'replace-grid', target: node.id, grid: next }];
      }),
      ...emitters.flatMap((node): FieldEditOperation[] => {
        const next = emitter(node.producer);
        return next.detail === node.producer.detail
          ? []
          : [{ kind: 'replace-complex-producer', target: node.id, producer: next }];
      }),
    ];
    if (rate !== sliceRate) {
      onIntent();
      controller.editQualityWithRate(operations, name);
    } else if (operations.length) {
      onIntent();
      controller.beginPropertyGesture('quality', name);
      void controller.edit(operations, false, 'quality');
      controller.endPropertyGesture();
    }
  };
  const apply = (preset: QualityPreset) => {
    setBaseline(preset);
    editScene(
      (grid) => qualityGrid(grid, preset),
      (emitter) => qualityEmitter(emitter, preset),
      `Quality ${qualityPresetNames[preset]}`,
      moving ? qualityTable.sliceRate[preset] : sliceRate,
    );
    controller.setDisplay(qualityDisplay(display, preset, maxAnalysisCells));
  };
  // Grid and emitter values show the first object's; a note says when the others differ.
  const firstGrid = grids[0]?.grid;
  const gridSetting = (setting: GridSetting, read: (grid: GridDefinition) => number) => (
    <Numeric
      key={setting.key}
      label={`Grid ${setting.label.toLowerCase()}`}
      value={read(firstGrid!)}
      min={setting.min}
      max={setting.max}
      integer={setting.integer}
      step={setting.step}
      disabled={disabled}
      note={
        grids.some((node) => node.grid.solver === firstGrid!.solver && read(node.grid) !== read(firstGrid!))
          ? '(grids differ)'
          : undefined
      }
      change={(value) =>
        editScene(
          (grid) =>
            grid.solver !== firstGrid!.solver
              ? grid
              : setting.key === 'timeStep'
                ? { ...grid, timeStep: value }
                : { ...grid, params: { ...grid.params, [setting.key]: value } },
          (emitter) => emitter,
          `Grid ${setting.label.toLowerCase()}`,
        )
      }
    />
  );
  const firstEmitter = emitters[0]?.producer;
  const gridOptions = firstGrid
    ? gridSolverRows[firstGrid.solver].params.filter(
        (setting) => setting.key in qualityTable.grids[firstGrid.solver].params,
      )
    : [];
  const extraQualityCount =
    Number(moving) + Number(firstEmitter !== undefined) + (firstGrid ? 1 + gridOptions.length : 0);
  return (
    <section class='main-controls mc-panel' aria-label='Quality settings'>
      {group(
        'Quality',
        'quality',
        <div class='mc-quality-preset'>
          <span title={label.differences.length ? label.differences.join('\n') : undefined}>
            {select(
              'Quality preset',
              label.differences.length ? editedOption : label.preset,
              (value) => apply((value === editedOption ? baseline : value) as QualityPreset),
              [
                ...(label.differences.length
                  ? [option(editedOption, `${qualityPresetNames[label.preset]} · edited`)]
                  : []),
                ...qualityPresets.map((preset) => option(preset, qualityPresetNames[preset])),
              ],
              disabled,
            )}
          </span>
          {label.differences.length > 0 &&
            (label.differences.length > 2 ? (
              <details class='mc-quality-differences'>
                <summary class='explorer-preset-summary' title={label.differences.join('\n')}>
                  {label.differences.length} differences
                </summary>
                <ul>
                  {label.differences.map((difference) => (
                    <li key={difference}>{difference}</li>
                  ))}
                </ul>
              </details>
            ) : (
              <span class='explorer-preset-summary' title={label.differences.join('\n')}>
                {label.differences.length} {label.differences.length === 1 ? 'difference' : 'differences'}
              </span>
            ))}
          {label.differences.length > 0 && (
            <button
              type='button'
              aria-label={`Reapply ${qualityPresetNames[label.preset]} quality`}
              title={label.differences.join('\n')}
              disabled={disabled}
              onClick={() => apply(label.preset)}
            >
              ↺
            </button>
          )}
        </div>,
        select(
          'Supersampling',
          String(display.supersampling),
          (samples) => controller.setDisplay({ ...display, supersampling: Number(samples) as Supersampling }),
          [option('1', 'Off'), option('2', '2x2'), option('4', '4x4')],
          disabled,
        ),
        <Numeric
          label='Analysis cells'
          value={Math.min(display.analysisCells, maxAnalysisCells)}
          min={MIN_ANALYSIS_CELL_BUDGET}
          max={Number.isFinite(maxAnalysisCells) ? maxAnalysisCells : undefined}
          integer
          disabled={disabled}
          change={(analysisCells) => controller.setDisplay({ ...display, analysisCells })}
        />,
        extraQualityCount > 0 && (
          <DrawerMore name='quality' count={extraQualityCount}>
            {moving && (
              <Numeric
                label='Motion slices per second'
                value={sliceRate}
                min={sliceRateRange.min}
                max={sliceRateRange.max}
                integer
                logarithmic
                disabled={disabled}
                change={(rate) =>
                  editScene(
                    (grid) => grid,
                    (emitter) => emitter,
                    'Motion slice rate',
                    rate,
                  )
                }
              />
            )}
            {firstEmitter && (
              <Numeric
                label='Emitter detail'
                value={firstEmitter.detail}
                min={1}
                max={maxEmitterDetail}
                integer
                disabled={disabled}
                note={
                  emitters.some((node) => node.producer.detail !== firstEmitter.detail)
                    ? '(emitters differ)'
                    : undefined
                }
                change={(detail) =>
                  editScene(
                    (grid) => grid,
                    (emitter) => ({ ...emitter, detail }),
                    'Emitter detail',
                  )
                }
              />
            )}
            {firstGrid && [
              gridSetting(gridSolverRows[firstGrid.solver].timeStep, (grid) => grid.timeStep),
              ...gridOptions.map((setting) => gridSetting(setting, (grid) => grid.params[setting.key])),
            ]}
          </DrawerMore>
        ),
      )}
    </section>
  );
}
