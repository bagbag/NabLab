import { Fragment } from 'preact';
import { useState } from 'preact/hooks';

import {
  drivingEmitters,
  gridBindingRule,
  type FieldObjectDefinition,
  type GridFieldObject,
} from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import {
  crystalState,
  gridExtentRange,
  gridNeededSize,
  gridSizeRange,
  gridTopFrequency,
  gridSolverRows,
  gridUnitsOf,
  gridUnitsPresets,
  gridUnitsRows,
  lbmReynoldsLengthRange,
  snapExtent,
  type GridDefinition,
  type GridEdges,
  type GridRole,
  type GridUnits,
} from '../model/grid-field';
import { lbmReynolds, lbmStepsPerSecond } from '../runtime/grid-solvers/lbm';
import { button, Numeric, option, select } from './control-fields';
import { DrawerBlock, DrawerMore } from './drawer-block';
import type { RecordPlateTarget } from './record-plate';

const edgeLabels: Readonly<Record<GridEdges, string>> = {
  open: 'Open (absorbing band)',
  reflect: 'Reflect',
  wrap: 'Wrap',
  'open-air': 'Open air (closed ground)',
};

/**
 * A grid's settings from its solver row: size (Refine), extent (Expand), edges, the time step, the row's params, an
 * input picker per role with its mapping values, and the lock-in reference, each a history edit that keeps the waves
 * running, and Restart, which is not. Fields commit on Enter or blur, since every value that reaches the grid
 * resamples its running state. The binding rule reads the whole document under `root`; the pickers offer the
 * allowed targets among `nodes`, the shown branch's objects.
 */
export function GridPanel({
  grid,
  root,
  nodes,
  onEdit,
  onRestart,
  status,
  sizeRefusal,
  recordPlate,
  disabled = false,
}: {
  grid: GridFieldObject;
  root: FieldObjectDefinition;
  nodes: readonly FieldObjectDefinition[];
  onEdit: (operation: FieldEditOperation) => void;
  onRestart: () => void;
  status?: 'Running' | 'Paused' | 'Halted' | 'Off';
  sizeRefusal?: Readonly<{ requestedSize: number; keptSize: number; reason: 'memory' | 'limit' }>;
  recordPlate?: Readonly<{
    arm: (target: RecordPlateTarget) => void;
    cancel: () => void;
    armed: boolean;
    pending: boolean;
    message?: string;
  }>;
  disabled?: boolean;
}) {
  const definition = grid.grid,
    row = gridSolverRows[definition.solver];
  const edit = (patch: Partial<GridDefinition>) =>
    onEdit({ kind: 'replace-grid', target: grid.id, grid: { ...definition, ...patch } });
  const extentAtSize = (extent: number, size = definition.size) =>
    row.powerOfTwo ? snapExtent(extent, size) : extent;
  const index = new Map<string, FieldObjectDefinition>();
  const visit = (node: FieldObjectDefinition) => {
    index.set(node.id, node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(root);
  const refusal = gridBindingRule(index);
  /** Binds `role` to `object` keeping its mapping values, or unbinds it when `object` is empty. */
  const bind = (role: GridRole, object: string) => {
    const { [role.key]: prior, ...rest } = definition.inputs;
    const mapping =
      prior?.mapping ?? Object.fromEntries(role.mapping.map(({ key, initial }) => [key, initial]));
    edit({ inputs: object ? { ...rest, [role.key]: { object, mapping } } : rest });
  };
  const emittersRole = row.roles.find((role) => role.kind === 'emitters'),
    emitters = drivingEmitters(root, emittersRole && definition.inputs[emittersRole.key]?.object),
    references = emitters.filter((node) => node.producer.waveform.kind === 'steady'),
    units = gridUnitsOf(definition),
    producers = emitters.map((node) => node.producer),
    needed = gridNeededSize(producers);
  return (
    <section class='main-controls grid-panel' aria-label='Grid settings'>
      <div class='mc-buttons explorer-grid-status'>
        {status && <span data-grid-status={status}>{status}</span>}
        {button('Restart', onRestart, disabled)}
      </div>
      {definition.solver === 'wave' && recordPlate && (
        <RecordPlateControls
          grid={grid}
          action={recordPlate}
          disabled={disabled || status === 'Off' || status === 'Halted'}
        />
      )}
      <DrawerBlock title='Size and edges' name='object-grid-size'>
        <Numeric
          label={`Size (nodes per ${units.length})`}
          value={definition.size}
          min={gridSizeRange.min}
          max={gridSizeRange.max}
          integer
          disabled={disabled}
          change={(size) =>
            edit(
              row.powerOfTwo
                ? {
                    size,
                    extent: {
                      width: extentAtSize(definition.extent.width, size),
                      height: extentAtSize(definition.extent.height, size),
                    },
                  }
                : { size },
            )
          }
        />
        {sizeRefusal && (
          <p role='status' class='grid-size-refusal'>
            {sizeRefusal.reason === 'memory'
              ? `${sizeRefusal.requestedSize} nodes need more GPU memory than is free. Kept ${sizeRefusal.keptSize}.`
              : `${sizeRefusal.requestedSize} nodes exceed the device limit. Kept ${sizeRefusal.keptSize}.`}
          </p>
        )}
        <Numeric
          label={`Width (${units.length})`}
          value={definition.extent.width}
          min={gridExtentRange.min}
          max={gridExtentRange.max}
          disabled={disabled}
          change={(width) => edit({ extent: { ...definition.extent, width: extentAtSize(width) } })}
        />
        <Numeric
          label={`Height (${units.length})`}
          value={definition.extent.height}
          min={gridExtentRange.min}
          max={gridExtentRange.max}
          disabled={disabled}
          change={(height) => edit({ extent: { ...definition.extent, height: extentAtSize(height) } })}
        />
        {select(
          'Units',
          definition.units ?? 'radio',
          (value) => {
            const { units: _prior, ...rest } = definition;
            onEdit({
              kind: 'replace-grid',
              target: grid.id,
              grid: value === 'radio' ? rest : { ...rest, units: value as Exclude<GridUnits, 'radio'> },
            });
          },
          gridUnitsPresets.map((preset) => option(preset, gridUnitsRows[preset].label)),
          disabled,
        )}
        {needed > definition.size && (
          <p role='status' class='grid-resolution' aria-label='Under-resolved frequency'>
            {`Emitters reach ${Number((gridTopFrequency(producers) * units.frequencyScale).toPrecision(3))} ${units.frequency}, too fine for ${definition.size} nodes per ${units.length}: `}
            {needed > gridSizeRange.max
              ? `${needed} are needed, above the largest Size (${gridSizeRange.max}).`
              : `raise Size to ${needed}.`}
          </p>
        )}
        {select(
          'Edges',
          definition.edges,
          (edges) => edit({ edges: edges as GridEdges }),
          row.edges.map((edges) =>
            option(
              edges,
              edges === 'open' && (definition.solver === 'lbm' || definition.solver === 'fluid')
                ? 'Open (inflow left, outflow right)'
                : edgeLabels[edges],
            ),
          ),
          disabled,
        )}
      </DrawerBlock>
      <DrawerBlock title='Physics' name='object-grid-physics'>
        {row.timeStep.min < row.timeStep.max && (
          <Numeric
            label={row.timeStep.label}
            value={definition.timeStep}
            min={row.timeStep.min}
            max={row.timeStep.max}
            disabled={disabled}
            change={(timeStep) => edit({ timeStep })}
          />
        )}
        {row.params.map((setting) => (
          <Numeric
            key={setting.key}
            label={setting.label}
            value={definition.params[setting.key]}
            min={setting.min}
            max={setting.max}
            integer={setting.integer}
            step={setting.step}
            note={
              definition.solver === 'crystal' && setting.key === 'temperature'
                ? `(${crystalState(definition.params.temperature)})`
                : setting.words && `(${setting.words[definition.params[setting.key]]})`
            }
            disabled={disabled}
            change={(value) => edit({ params: { ...definition.params, [setting.key]: value } })}
          />
        ))}
        {definition.solver === 'lbm' && (
          <DrawerMore name='object-grid-physics' count={1}>
            <Numeric
              label='Reynolds length'
              value={definition.reynoldsLength ?? lbmReynoldsLengthRange.initial}
              min={lbmReynoldsLengthRange.min}
              max={lbmReynoldsLengthRange.max}
              note={`(Re ${Math.round(lbmReynolds(definition))})`}
              disabled={disabled}
              change={(reynoldsLength) => edit({ reynoldsLength })}
            />
          </DrawerMore>
        )}
        {definition.solver === 'lbm' && (
          <small class='grid-steps'>{Math.round(lbmStepsPerSecond(definition))} steps/s</small>
        )}
      </DrawerBlock>
      {(row.roles.length > 0 || emittersRole) && (
        <DrawerBlock title='Inputs' name='object-grid-inputs'>
          {row.roles.map((role) => {
            const input = definition.inputs[role.key];
            return (
              <Fragment key={role.key}>
                {select(
                  `${role.label} input`,
                  input?.object ?? '',
                  (object) => bind(role, object),
                  [
                    option('', 'None'),
                    ...nodes
                      .filter((node) => node.id === input?.object || !refusal(grid, role.key, node.id))
                      .map((node) => option(node.id, node.name)),
                  ],
                  disabled,
                )}
                {input &&
                  role.mapping.map((setting) => (
                    <Numeric
                      key={`${role.key}-${setting.key}`}
                      label={`${role.label} ${setting.label.toLowerCase()}`}
                      value={input.mapping[setting.key]}
                      min={setting.min}
                      max={setting.max}
                      disabled={disabled}
                      change={(value) =>
                        edit({
                          inputs: {
                            ...definition.inputs,
                            [role.key]: { ...input, mapping: { ...input.mapping, [setting.key]: value } },
                          },
                        })
                      }
                    />
                  ))}
              </Fragment>
            );
          })}
          {emittersRole &&
            definition.inputs[emittersRole.key] &&
            select(
              'Lock-in reference',
              definition.reference ?? '',
              (reference) => {
                const { reference: _prior, ...rest } = definition;
                onEdit({
                  kind: 'replace-grid',
                  target: grid.id,
                  grid: reference ? { ...rest, reference } : rest,
                });
              },
              [
                option('', 'Strongest steady emitter'),
                ...references.map((node) => option(node.id, node.name)),
                // A dangling, disabled or unsteady reference is valid: the strongest stands in until it names a driving steady
                // emitter again.
                ...(definition.reference && !references.some((node) => node.id === definition.reference)
                  ? [
                      option(
                        definition.reference,
                        `${index.get(definition.reference)?.name ?? definition.reference} (off or not steady; strongest used)`,
                      ),
                    ]
                  : []),
              ],
              disabled,
            )}
        </DrawerBlock>
      )}
    </section>
  );
}

/** The blow-up notice (fx-igbl): each halted grid of the shown branch, with Restart. */
export function GridHaltNotice({
  nodes,
  halted,
  onRestart,
}: {
  nodes: readonly FieldObjectDefinition[];
  halted: ReadonlySet<string>;
  onRestart: (id: string) => void;
}) {
  return (
    <>
      {nodes
        .filter((node) => node.kind === 'grid' && halted.has(node.id))
        .map((node) => (
          <p role='alert' class='explorer-error' key={node.id}>
            {`Grid '${node.name}' blew up and stopped. `}
            {button('Restart', () => onRestart(node.id))}
          </p>
        ))}
    </>
  );
}

function RecordPlateControls({
  grid,
  action,
  disabled,
}: {
  grid: GridFieldObject;
  action: NonNullable<Parameters<typeof GridPanel>[0]['recordPlate']>;
  disabled: boolean;
}) {
  const [output, setOutput] = useState<RecordPlateTarget['output']>('density');
  const [preferred, setPreferred] = useState<RecordPlateTarget['role']>('loss');
  const roles = (['loss', 'index'] as const).filter((role) => !grid.grid.inputs[role]);
  const role = roles.includes(preferred) ? preferred : roles[0];
  const settingDisabled = disabled || action.armed || action.pending;
  return (
    <DrawerBlock title='Record plate' name='object-grid-record-plate' onCollapse={action.cancel}>
      {role ? (
        <>
          {select(
            'Record output',
            output,
            (value) => setOutput(value as RecordPlateTarget['output']),
            [option('density', 'Mean-square strength'), option('value', 'Wave')],
            settingDisabled,
          )}
          {select(
            'Bind recorded plate to',
            role,
            (value) => setPreferred(value as RecordPlateTarget['role']),
            roles.map((value) => option(value, value === 'loss' ? 'Loss' : 'Index')),
            settingDisabled,
          )}
          <div class='mc-buttons'>
            {action.armed
              ? button('Cancel recording', action.cancel)
              : button('Record plate', () => action.arm({ grid: grid.id, output, role }), settingDisabled)}
          </div>
        </>
      ) : (
        <small>Detach Loss or Index in Inputs to record another plate.</small>
      )}
      {(action.armed || action.message) && (
        <p role='status'>{action.armed ? 'Drag a rectangle on the field.' : action.message}</p>
      )}
    </DrawerBlock>
  );
}
