import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import { gridSolverRows, lbmReynoldsLengthRange, type GridDefinition } from './grid-field';

const flowSetups = handoff.types.flows.setups;

type GridSetupChoice = Readonly<{ id: string; label: string; hint: string }> &
  (
    | Readonly<{ grid: GridDefinition; differences: readonly string[]; edited: boolean; reason?: never }>
    | Readonly<{ reason: string; grid?: never; differences?: never; edited?: never }>
  );

export function gridSetupChoices(grid: GridDefinition): readonly GridSetupChoice[] {
  return flowSetups
    .filter((preset) => preset.for === `grid:${grid.solver}`)
    .map((preset): GridSetupChoice => {
      const choice = { id: `flows/${preset.id}`, label: preset.label, hint: preset.hint };
      const changes: Record<string, number> = Object.fromEntries(
        Object.entries(preset.set ?? {}).filter(
          (entry): entry is [string, number] => typeof entry[1] === 'number',
        ),
      );
      const settings = gridSolverRows[grid.solver].params;
      if (preset.target) {
        const inflow = grid.params.inflow;
        if (inflow === 0) {
          return { ...choice, reason: 'Set a positive Inflow speed to target a Reynolds number.' };
        }
        changes.viscosity =
          (inflow * (grid.reynoldsLength ?? lbmReynoldsLengthRange.initial)) / preset.target.reynolds;
      }
      const invalid = settings.find(
        ({ key, min, max }) => changes[key] !== undefined && (changes[key] < min || changes[key] > max),
      );
      if (invalid) {
        const direction = changes[invalid.key] > invalid.max ? 'Lower' : 'Raise';
        return {
          ...choice,
          reason: `${direction} Inflow speed to reach this Reynolds number within the viscosity range.`,
        };
      }
      const differences = settings.flatMap(({ key, label }) =>
        changes[key] !== undefined && changes[key] !== grid.params[key]
          ? [`${label} ${changes[key]} → ${grid.params[key]}`]
          : [],
      );
      return {
        ...choice,
        grid: { ...grid, params: { ...grid.params, ...changes } },
        differences,
        edited: differences.length > 0,
      };
    });
}
