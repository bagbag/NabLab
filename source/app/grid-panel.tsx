import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import {
  gridExtentRange,
  gridSizeRange,
  gridSolverRows,
  type GridDefinition,
  type GridEdges,
} from '../model/grid-field';
import { button, Numeric, option, select } from './control-fields';

const edgeLabels: Readonly<Record<GridEdges, string>> = {
  open: 'Open (absorbing band)',
  reflect: 'Reflect',
  wrap: 'Wrap',
};

/**
 * A grid's settings from its solver row: size (Refine), extent (Expand), edges, the time step and the row's params,
 * each a history edit that keeps the waves running, and Restart, which is not. Fields commit on Enter or blur, since
 * every value that reaches the grid resamples its running state.
 */
export function GridPanel({
  grid,
  onEdit,
  onRestart,
  disabled = false,
}: {
  grid: GridFieldObject;
  onEdit: (operation: FieldEditOperation) => void;
  onRestart: () => void;
  disabled?: boolean;
}) {
  const definition = grid.grid,
    row = gridSolverRows[definition.solver];
  const edit = (patch: Partial<GridDefinition>) =>
    onEdit({ kind: 'replace-grid', target: grid.id, grid: { ...definition, ...patch } });
  return (
    <section class='main-controls grid-panel' aria-label='Grid settings'>
      <fieldset>
        <legend>{row.label} grid</legend>
        <Numeric
          label='Size (nodes per unit)'
          value={definition.size}
          min={gridSizeRange.min}
          max={gridSizeRange.max}
          integer
          step={64}
          commit='change'
          disabled={disabled}
          change={(size) => edit({ size })}
        />
        <Numeric
          label='Width'
          value={definition.extent.width}
          min={gridExtentRange.min}
          max={gridExtentRange.max}
          commit='change'
          disabled={disabled}
          change={(width) => edit({ extent: { ...definition.extent, width } })}
        />
        <Numeric
          label='Height'
          value={definition.extent.height}
          min={gridExtentRange.min}
          max={gridExtentRange.max}
          commit='change'
          disabled={disabled}
          change={(height) => edit({ extent: { ...definition.extent, height } })}
        />
        {select(
          'Edges',
          definition.edges,
          (edges) => edit({ edges: edges as GridEdges }),
          row.edges.map((edges) => option(edges, edgeLabels[edges])),
          disabled,
        )}
        <Numeric
          label={row.timeStep.label}
          value={definition.timeStep}
          min={row.timeStep.min}
          max={row.timeStep.max}
          commit='change'
          disabled={disabled}
          change={(timeStep) => edit({ timeStep })}
        />
        {row.params.map((setting) => (
          <Numeric
            key={setting.key}
            label={setting.label}
            value={definition.params[setting.key]}
            min={setting.min}
            max={setting.max}
            commit='change'
            disabled={disabled}
            change={(value) => edit({ params: { ...definition.params, [setting.key]: value } })}
          />
        ))}
        <div class='mc-buttons'>{button('Restart', onRestart, disabled)}</div>
      </fieldset>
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
