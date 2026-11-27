import { Fragment } from 'preact';
import { useState } from 'preact/hooks';

import type { EmitterProducer } from '../model/complex-field';
import { gridBindingRule, type FieldObjectDefinition, type GridFieldObject } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import {
  gridExtentRange,
  gridNeededSize,
  gridSizeRange,
  gridTopFrequency,
  gridSolverRows,
  gridUnitsOf,
  gridUnitsPresets,
  gridUnitsRows,
  type GridDefinition,
  type GridEdges,
  type GridRole,
  type GridUnits,
} from '../model/grid-field';
import { lbmReynolds, lbmStepsPerSecond } from '../runtime/grid-solvers/lbm';
import { button, Numeric, option, select } from './control-fields';
import { DrawerBlock, DrawerMore } from './drawer-block';

const edgeLabels: Readonly<Record<GridEdges, string>> = {
  open: 'Open (absorbing band)',
  reflect: 'Reflect',
  wrap: 'Wrap',
};

/**
 * The emitters under the bound emitters group that are enabled with every ancestor, in tree order: the ones that
 * drive the grid (`gridEmitters` in runtime/field-session.ts).
 */
function drivingEmitters(root: FieldObjectDefinition, group: string | undefined) {
  const found: (FieldObjectDefinition & { kind: 'complex-field'; producer: EmitterProducer })[] = [];
  const visit = (node: FieldObjectDefinition, enabled: boolean, inside: boolean) => {
    const on = enabled && node.enabled,
      within = inside || node.id === group;
    if (within && on && node.kind === 'complex-field' && node.producer.kind === 'emitter') {
      found.push(node as (typeof found)[number]);
    } else if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, on, within));
    }
  };
  if (group !== undefined) {
    visit(root, true, false);
  }
  return found;
}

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
  disabled = false,
}: {
  grid: GridFieldObject;
  root: FieldObjectDefinition;
  nodes: readonly FieldObjectDefinition[];
  onEdit: (operation: FieldEditOperation) => void;
  onRestart: () => void;
  status?: 'Running' | 'Paused' | 'Halted' | 'Off';
  disabled?: boolean;
}) {
  const definition = grid.grid,
    row = gridSolverRows[definition.solver];
  // The length the Lattice Boltzmann readout takes its Reynolds number for: a view setting, not part of the grid.
  const [reynoldsLength, setReynoldsLength] = useState(0.1);
  const edit = (patch: Partial<GridDefinition>) =>
    onEdit({ kind: 'replace-grid', target: grid.id, grid: { ...definition, ...patch } });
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
      <DrawerBlock title='Size and edges' name='object-grid-size'>
        <Numeric
          label={`Size (nodes per ${units.length})`}
          value={definition.size}
          min={gridSizeRange.min}
          max={gridSizeRange.max}
          integer
          disabled={disabled}
          change={(size) => edit({ size })}
        />
        <Numeric
          label={`Width (${units.length})`}
          value={definition.extent.width}
          min={gridExtentRange.min}
          max={gridExtentRange.max}
          disabled={disabled}
          change={(width) => edit({ extent: { ...definition.extent, width } })}
        />
        <Numeric
          label={`Height (${units.length})`}
          value={definition.extent.height}
          min={gridExtentRange.min}
          max={gridExtentRange.max}
          disabled={disabled}
          change={(height) => edit({ extent: { ...definition.extent, height } })}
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
              edges === 'open' && definition.solver === 'lbm'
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
            disabled={disabled}
            change={(value) => edit({ params: { ...definition.params, [setting.key]: value } })}
          />
        ))}
        {definition.solver === 'lbm' && (
          <DrawerMore name='object-grid-physics' count={1}>
            <Numeric
              label='Reynolds length'
              value={reynoldsLength}
              min={0.001}
              max={gridExtentRange.max}
              note={`(Re ${Math.round(lbmReynolds(definition, reynoldsLength))})`}
              disabled={disabled}
              change={setReynoldsLength}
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
