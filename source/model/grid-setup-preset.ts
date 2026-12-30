import { cityShakesSoil } from './city-block';
import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import {
  gasGamma,
  gridSolverRows,
  isingCriticalTemperature,
  lbmReynoldsLengthRange,
  xyTransitionTemperature,
  type GridDefinition,
  type GridSolver,
  type GridSetting,
} from './grid-field';
import { roomCelsius } from './scene-presentation.ts';

const families = {
  wave: 'waves',
  light: 'light',
  poisson: 'poisson',
  growth: 'growth',
  quantum: 'quantum',
  lbm: 'flows',
  fluid: 'flows',
  'shallow-water': 'water',
  heat: 'heat',
  'gray-scott': 'patterns',
  barkley: 'patterns',
  smoothlife: 'patterns',
  gas: 'gas',
  crystal: 'crystals',
  'gas-dynamics': 'gas-dynamics',
  elastic: 'elastic',
  splash: 'splash',
  vessel: 'vessel',
  piston: 'piston',
  city: 'city',
  bridge: 'bridge',
  glass: 'glass',
  drop: 'drop',
  plastic: 'plastic',
  wine: 'wine',
  motor: 'motor',
  stirling: 'stirling',
  tokamak: 'tokamak',
  building: 'building',
  'heat-pump': 'heat-pump',
  towers: 'towers',
  tree: 'tree',
  strings: 'strings',
  tornado: 'tornado',
  avalanche: 'avalanche',
  house: 'house',
  sand: 'sand',
  'cloud-chamber': 'cloud-chamber',
  ship: 'ship',
  rain: 'rain',
  fault: 'fault',
  steam: 'steam',
  'machine-room': 'machine-room',
  'magnet-gas': 'magnet-gas',
  magnets: 'magnets',
  brake: 'brake',
  chain: 'chain',
  reactor: 'reactor',
  petrol: 'petrol',
  sound: 'sound',
  radar: 'radar',
  ising: 'spins',
  xy: 'spins',
} as const satisfies Partial<Record<GridSolver, keyof typeof handoff.types>>;

export function gridSetupFamily(solver: GridSolver) {
  return families[solver as keyof typeof families] as (typeof families)[keyof typeof families] | undefined;
}

type SetupRow = Readonly<{
  id: string;
  label: string;
  hint: string;
  for?: string;
  set?: Readonly<Record<string, string | number | undefined>>;
  target?: Readonly<{ reynolds?: number; inflowMach?: number }>;
  restarts?: boolean;
  warn?: string;
}>;

type GridSetupChoice = Readonly<{ id: string; label: string; hint: string }> &
  (
    | Readonly<{
        grid: GridDefinition;
        restart: boolean;
        differences: readonly string[];
        edited: boolean;
        reason?: never;
      }>
    | Readonly<{ reason: string; grid?: never; restart?: never; differences?: never; edited?: never }>
  );

export function inflowSoundSpeed(grid: GridDefinition): number {
  return Math.sqrt((gasGamma * grid.params.inflowPressure) / grid.params.inflowDensity);
}

export function gridSetupChoices(grid: GridDefinition): readonly GridSetupChoice[] {
  const family = gridSetupFamily(grid.solver);
  if (!family || family === 'waves' || family === 'quantum') {
    return [];
  }
  const rows: readonly SetupRow[] = handoff.types[family].setups;
  const settings = gridSolverRows[grid.solver].params;
  return rows
    .filter((preset) => !preset.for || preset.for === `grid:${grid.solver}`)
    .map((preset): GridSetupChoice => {
      const choice = { id: `${family}/${preset.id}`, label: preset.label, hint: preset.hint };
      const changes: Record<string, number> = {};
      const inputs = { ...grid.inputs };
      const bindingDifferences: string[] = [];
      for (const [key, value] of Object.entries(preset.set ?? {})) {
        if (typeof value === 'number' && settings.some((setting) => setting.key === key)) {
          changes[key] = value;
        } else if (
          key === 'seaLevel' &&
          grid.solver === 'shallow-water' &&
          (value === '+0.2 × ground depth' || value === '−0.2 × ground depth')
        ) {
          const deepest = grid.inputs.ground?.mapping.deepest;
          if (!deepest) {
            return { ...choice, reason: 'Bind Ground to set a tide relative to its depth.' };
          }
          changes.seaLevel = (value === '+0.2 × ground depth' ? 0.2 : -0.2) * deepest;
        } else if (
          key === 'temperature' &&
          family === 'spins' &&
          (value === '3 × Tc' || value === '0.4 × Tc' || value === 'Tc')
        ) {
          const critical = grid.solver === 'ising' ? isingCriticalTemperature : xyTransitionTemperature;
          changes.temperature = critical * (value === '3 × Tc' ? 3 : value === '0.4 × Tc' ? 0.4 : 1);
        } else if (preset.id === 'insulated' && family === 'heat') {
          return {
            ...choice,
            reason: 'Raising the Conductivity maximum cannot make the walls insulate more.',
          };
        } else if (family === 'poisson' && typeof value === 'number' && key.startsWith('@input:')) {
          const mapping = key.match(/^@input:(\w+)[.]mapping[.](\w+)$/);
          const role = gridSolverRows[grid.solver].roles.find(({ key }) => key === mapping?.[1]);
          const setting = role?.mapping.find(({ key }) => key === mapping?.[2]);
          if (!role || !setting || value < setting.min || value > setting.max) {
            throw Error(`Invalid Setup mapping '${key}' in '${choice.id}'`);
          }
          const bound = inputs[role.key];
          if (!bound) {
            return { ...choice, reason: `Bind ${role.label} to use this Setup.` };
          }
          if (bound.mapping[setting.key] !== value) {
            bindingDifferences.push(
              `${role.label} ${setting.label} ${value} → ${bound.mapping[setting.key]}`,
            );
            inputs[role.key] = { ...bound, mapping: { ...bound.mapping, [setting.key]: value } };
          }
        } else {
          throw Error(`Unknown Setup setting '${key}' in '${choice.id}'`);
        }
      }
      if (preset.target?.reynolds !== undefined) {
        const inflow = grid.params.inflow;
        if (inflow === 0) {
          return { ...choice, reason: 'Set a positive Inflow speed to target a Reynolds number.' };
        }
        changes.viscosity =
          (inflow * (grid.reynoldsLength ?? lbmReynoldsLengthRange.initial)) / preset.target.reynolds;
      }
      if (preset.target?.inflowMach !== undefined) {
        if (grid.edges !== 'open') {
          return { ...choice, reason: 'Use Open edges to admit an inflow.' };
        }
        changes.inflowSpeed = preset.target.inflowMach * inflowSoundSpeed(grid);
      }
      if (
        family === 'gas-dynamics' &&
        preset.id === 'shock-tube' &&
        !(grid.inputs.pressure && grid.inputs.pressure.mapping.value > grid.params.pressure)
      ) {
        return { ...choice, reason: 'Bind an Initial pressure region above ambient pressure.' };
      }
      const invalid = settings.find(
        ({ key, min, max }) => changes[key] !== undefined && (changes[key] < min || changes[key] > max),
      );
      if (invalid) {
        const direction = changes[invalid.key] > invalid.max ? 'Lower' : 'Raise';
        return {
          ...choice,
          reason:
            preset.target?.reynolds !== undefined
              ? `${direction} Inflow speed to reach this Reynolds number within the viscosity range.`
              : `${invalid.label} would exceed its supported range [${invalid.min}, ${invalid.max}].`,
        };
      }
      const differences = settings.flatMap(({ key, label }) =>
        changes[key] !== undefined && changes[key] !== grid.params[key]
          ? [`${label} ${changes[key]} → ${grid.params[key]}`]
          : [],
      );
      differences.push(...bindingDifferences);
      const removeInitial = family === 'spins' && preset.id === 'quench' && grid.inputs.initial;
      const { initial: _initial, ...randomInputs } = inputs;
      if (removeInitial) {
        differences.push('Initial state is bound; Quench starts from random spins.');
      }
      const restart =
        preset.restarts === true ||
        (family === 'water' && changes.seaLevel !== undefined) ||
        (family === 'gas' && changes.temperature !== undefined);
      return {
        ...choice,
        hint: [
          choice.hint,
          preset.warn === 'slow on weak GPUs' ? 'May be slow on weaker GPUs.' : '',
          removeInitial ? 'Clears the Initial state binding.' : '',
          family === 'poisson' && preset.id === 'contrast'
            ? 'Raises the Conductivity ceiling. The bound field determines the actual contrast.'
            : '',
          family === 'spins' && grid.inputs.temperature
            ? 'Changes the base temperature; the Temperature input still adds to it.'
            : '',
        ]
          .filter(Boolean)
          .join(' '),
        grid: {
          ...grid,
          params: { ...grid.params, ...changes },
          inputs: removeInitial ? randomInputs : inputs,
        },
        restart,
        differences,
        edited: differences.length > 0,
      };
    });
}

type DialRow = Readonly<{
  label: string;
  role: string;
  for?: string;
  range?: readonly [number, number];
  scale?: string;
  restartsOnRelease?: boolean;
  /** Shown only while this role is bound: the row belongs to the scenes that use it. */
  with?: string;
  /** Hidden while this role is bound. */
  without?: string;
  /** The setting is a temperature about 0, shown on the room's °C scale. */
  celsius?: boolean;
}>;

type GridPresetDial = DialRow &
  (
    | Readonly<{ reason: string }>
    | Readonly<{
        reason?: never;
        setting: GridSetting;
        owner: string;
        min: number;
        max: number;
        restart: boolean;
        value: number;
        apply: (value: number) => GridDefinition;
      }>
  );

/** The family's rows that belong to this grid. */
function dialRows(grid: GridDefinition): readonly DialRow[] {
  const family = gridSetupFamily(grid.solver);
  // JSON types a `range` pair as number[].
  const rows = (family ? handoff.types[family].dials : []) as readonly DialRow[];
  return rows.filter(
    (row) =>
      !(
        (row.for && row.for !== `grid:${grid.solver}`) ||
        (row.with && !grid.inputs[row.with]) ||
        (row.without && grid.inputs[row.without]) ||
        // The kind of soil is one to choose only where an earthquake shakes it.
        (row.role === '@grid.params.ground' && !cityShakesSoil(grid.params)) ||
        // A Fluid without open edges has no inflow.
        (row.role === '@grid.params.inflow' && grid.solver === 'fluid' && grid.edges !== 'open')
      ),
  );
}

/** Any setting of the grid by its role, on the terms of the family's own dial where it has one. */
export function gridDial(grid: GridDefinition, role: string): GridPresetDial | undefined {
  return gridDials(grid, [dialRows(grid).find((row) => row.role === role) ?? { label: role, role }])[0];
}

export function gridPresetDials(grid: GridDefinition): GridPresetDial[] {
  return gridDials(grid, dialRows(grid));
}

function gridDials(grid: GridDefinition, rows: readonly DialRow[]): GridPresetDial[] {
  const solver = gridSolverRows[grid.solver];
  return rows.flatMap<GridPresetDial>((row) => {
    const parameter = row.role.match(/^@grid[.]params[.](\w+)$/)?.[1];
    const input = row.role.match(/^@input:(\w+)[.]mapping[.](\w+)$/);
    const inputRole = input && solver.roles.find(({ key }) => key === input[1]);
    const setting = parameter
      ? solver.params.find(({ key }) => key === parameter)
      : inputRole && inputRole.mapping.find(({ key }) => key === input![2]);
    if (!setting) {
      return [];
    }
    if (inputRole && !grid.inputs[inputRole.key]) {
      return [{ ...row, reason: `Bind the ${inputRole.label} input to use ${row.label}.` }];
    }
    const raw = parameter ? grid.params[parameter] : grid.inputs[input![1]]!.mapping[input![2]];
    const mach = grid.solver === 'gas-dynamics' && parameter === 'inflowSpeed';
    if (mach && grid.edges !== 'open') {
      return [{ ...row, reason: 'Use Open boundaries to set inflow Mach.' }];
    }
    const ratio =
      grid.solver === 'elastic' && parameter === 'pSpeed'
        ? grid.params.sSpeed / grid.params.pSpeed
        : undefined;
    const soundSpeed = mach ? inflowSoundSpeed(grid) : 1;
    const sMax = solver.params.find(({ key }) => key === 'sSpeed')?.max;
    const shown = (value: number) =>
      row.celsius ? roomCelsius.zero + roomCelsius.perUnit * value : value / soundSpeed;
    const min = shown(setting.min);
    const max = ratio && sMax !== undefined ? Math.min(setting.max, sMax / ratio) : shown(setting.max);
    const restart =
      row.restartsOnRelease === true ||
      (grid.solver === 'shallow-water' && parameter === 'seaLevel') ||
      (grid.solver === 'gas' && parameter === 'temperature');
    return [
      {
        ...row,
        setting,
        owner: inputRole ? `${inputRole.label} input` : 'Grid',
        min,
        max,
        restart,
        value: shown(raw),
        apply(value: number): GridDefinition {
          if (parameter) {
            return {
              ...grid,
              params: {
                ...grid.params,
                [parameter]: Math.min(setting.max, Math.max(setting.min, value * soundSpeed)),
                ...(ratio !== undefined ? { sSpeed: Math.min(sMax!, value * ratio) } : {}),
              },
            };
          }
          const [, role, key] = input!;
          const stored = row.celsius ? (value - roomCelsius.zero) / roomCelsius.perUnit : value;
          const binding = grid.inputs[role]!;
          return {
            ...grid,
            inputs: {
              ...grid.inputs,
              [role]: { ...binding, mapping: { ...binding.mapping, [key]: stored } },
            },
          };
        },
      },
    ];
  });
}
