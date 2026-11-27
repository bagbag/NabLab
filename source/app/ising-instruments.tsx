import { useEffect, useRef } from 'preact/hooks';

import type { GridFieldObject } from '../model/field-document';
import { gridSolverRows } from '../model/grid-field';
import { Numeric } from './control-fields';
import type { MainController } from './main-controller';

const limits = gridSolverRows.ising.params;
const instruments = [
  {
    key: 'temperature',
    label: 'Base temperature T',
    limits: limits.find(({ key }) => key === 'temperature')!,
  },
  { key: 'field', label: 'Base field h', limits: limits.find(({ key }) => key === 'field')! },
] as const;

export function IsingInstruments({
  controller,
  grid,
}: {
  controller: MainController;
  grid: GridFieldObject;
}) {
  const owner = useRef({}).current;
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner, grid.id]);
  const pending = controller.replacementPending.value;
  return (
    <section
      class='main-controls explorer-ising-instruments'
      aria-label='Ising instruments'
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onDblClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      {instruments.map(({ key, label, limits: { min, max } }) => {
        const value = grid.grid.params[key];
        const fraction = (value - min) / (max - min);
        return (
          <div key={key} class='explorer-ising-instrument'>
            {key === 'temperature' ? (
              <svg viewBox='0 0 22 38' aria-hidden='true'>
                <rect x='8' y='3' width='6' height='26' rx='3' fill='#6d829e' />
                <rect x='9' y={28 - 23 * fraction} width='4' height={23 * fraction} rx='2' fill='#f18b76' />
                <circle cx='11' cy='29' r='5' fill='#f18b76' />
                <circle cx='11' cy='29' r='6' fill='none' stroke='#cdddeb' />
              </svg>
            ) : (
              <svg viewBox='0 0 22 38' aria-hidden='true'>
                <path d='M5 10 v11 a6 6 0 0 0 12 0 V10' fill='none' stroke='#a3b4c8' stroke-width='5' />
                <path d='M5 10 v7' stroke={value < 0 ? '#70b2d8' : '#f18b76'} stroke-width='5' />
                <path d='M17 10 v7' stroke={value < 0 ? '#f18b76' : '#70b2d8'} stroke-width='5' />
              </svg>
            )}
            <Numeric
              label={label}
              value={value}
              min={min}
              max={max}
              step={0.01}
              slider
              disabled={pending}
              begin={() => controller.beginPropertyGesture(`ising-${key}`, label, owner)}
              end={() => controller.endPropertyGesture(owner)}
              change={(next) =>
                void controller
                  .edit(
                    [{ kind: 'patch-grid-parameter', target: grid.id, parameter: key, value: next }],
                    false,
                    `ising-${grid.id}-${key}`,
                  )
                  .catch(() => {
                    // The controller reports edit refusal with the rest of the scene's errors.
                  })
              }
            />
          </div>
        );
      })}
    </section>
  );
}
