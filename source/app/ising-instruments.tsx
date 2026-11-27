import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridSolverRows } from '../model/grid-field';
import type { ViewTransform } from '../model/view-transform';
import { Numeric } from './control-fields';
import type { MainController } from './main-controller';
import { useStageOverviewClearance } from './stage-overview-clearance';

const limits = gridSolverRows.ising.params;
const instruments = [
  {
    key: 'temperature',
    label: 'Base temperature T',
    limits: limits.find(({ key }) => key === 'temperature')!,
  },
  { key: 'field', label: 'Base field h', limits: limits.find(({ key }) => key === 'field')! },
] as const;
const warm = '#f18b76';
const cool = '#70b2d8';
const magnetArc = 'M5 10 v11 a6 6 0 0 0 12 0 V10';
const magnetEnds = ['M5 10 v7', 'M17 10 v7'] as const;
const magnetPoles = (field: number) => (field < 0 ? [cool, warm] : [warm, cool]);

export function isingInstrumentGrid(object: FieldObjectDefinition | undefined): GridFieldObject | undefined {
  return object?.kind === 'grid' &&
    object.grid.solver === 'ising' &&
    object.appearance === 'ising-instruments'
    ? object
    : undefined;
}

/** The accepted instrument values in a still, without its live form fields. */
export function paintIsingInstruments(
  context: CanvasRenderingContext2D,
  grid: GridFieldObject,
  view: ViewTransform,
) {
  const { cssWidth, cssHeight, insetRight = 0 } = view.raster;
  const scale = Math.max(0.6, Math.min(1, cssHeight / 360));
  if (cssWidth - insetRight < 150 * scale || cssHeight < 70 * scale) {
    return;
  }
  context.save();
  context.translate(9, 9);
  context.scale(scale, scale);
  context.beginPath();
  context.roundRect(0, 0, 150, 73, 8);
  context.fillStyle = '#111725eb';
  context.strokeStyle = '#607086';
  context.fill();
  context.stroke();
  context.font = '12px system-ui';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  for (const [
    index,
    {
      key,
      limits: { min, max },
    },
  ] of instruments.entries()) {
    const value = grid.grid.params[key];
    const fraction = (value - min) / (max - min);
    context.save();
    context.translate(8, 4 + index * 35);
    if (key === 'temperature') {
      context.fillStyle = '#6d829e';
      context.fillRect(8, 3, 6, 26);
      context.fillStyle = warm;
      context.fillRect(9, 28 - 23 * fraction, 4, 23 * fraction);
      context.beginPath();
      context.arc(11, 29, 5, 0, 2 * Math.PI);
      context.fill();
    } else {
      context.strokeStyle = '#a3b4c8';
      context.lineWidth = 5;
      context.stroke(new Path2D(magnetArc));
      const poles = magnetPoles(value);
      for (const [pole, path] of magnetEnds.entries()) {
        context.strokeStyle = poles[pole]!;
        context.stroke(new Path2D(path));
      }
    }
    context.fillStyle = '#f4f0ea';
    context.fillText(`Base ${key === 'temperature' ? 'T' : 'h'}  ${value.toFixed(2)}`, 29, 18);
    context.restore();
  }
  context.restore();
}

export function IsingInstruments({
  controller,
  grid,
  overview,
  wipe,
}: {
  controller: MainController;
  grid: GridFieldObject;
  overview: HTMLElement | null;
  wipe?: Readonly<{ minX: number; maxX: number }>;
}) {
  const owner = useRef({}).current;
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner, grid.id]);
  const pending = controller.replacementPending.value;
  const covered = wipe && wipe.maxX - wipe.minX < 224;
  const ref = useStageOverviewClearance(overview, wipe?.minX, wipe?.maxX);
  return (
    <section
      class='main-controls explorer-ising-instruments'
      ref={ref}
      aria-label='Ising instruments'
      inert={covered || undefined}
      style={wipe ? { left: wipe.minX + 16, display: covered ? 'none' : undefined } : undefined}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onDblClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      {instruments.map(({ key, label, limits: { min, max } }) => {
        const value = grid.grid.params[key];
        const fraction = (value - min) / (max - min);
        const poles = magnetPoles(value);
        return (
          <div key={key} class='explorer-ising-instrument'>
            {key === 'temperature' ? (
              <svg viewBox='0 0 22 38' aria-hidden='true'>
                <rect x='8' y='3' width='6' height='26' rx='3' fill='#6d829e' />
                <rect x='9' y={28 - 23 * fraction} width='4' height={23 * fraction} rx='2' fill={warm} />
                <circle cx='11' cy='29' r='5' fill={warm} />
                <circle cx='11' cy='29' r='6' fill='none' stroke='#cdddeb' />
              </svg>
            ) : (
              <svg viewBox='0 0 22 38' aria-hidden='true'>
                <path d={magnetArc} fill='none' stroke='#a3b4c8' stroke-width='5' />
                <path d={magnetEnds[0]} stroke={poles[0]} stroke-width='5' />
                <path d={magnetEnds[1]} stroke={poles[1]} stroke-width='5' />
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
