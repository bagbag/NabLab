import type { AmplitudeUnit, ScalarUnit } from '../model/field-output';
import type { FieldSessionCell } from '../runtime/field-session';
import { formatSampleValue } from '../visuals';

import './cell-diagram.css';

export type CellDiagramProps = Readonly<{ cell: FieldSessionCell | null; unit?: ScalarUnit | AmplitudeUnit }>;

const corners = [
  { name: 'Top-left', x: 44, y: 44, labelY: 17, stateY: 30 },
  { name: 'Top-right', x: 196, y: 44, labelY: 17, stateY: 30 },
  { name: 'Bottom-right', x: 196, y: 196, labelY: 216, stateY: 230 },
  { name: 'Bottom-left', x: 44, y: 196, labelY: 216, stateY: 230 },
] as const;

const diagramSpan = 152;

function localPosition(point: readonly [number, number]) {
  return { x: 44 + point[0] * diagramSpan, y: 44 + point[1] * diagramSpan };
}

function displayData(cell: FieldSessionCell | null, unit?: ScalarUnit | AmplitudeUnit) {
  if (!cell) {
    return null;
  }
  const { observation } = cell;
  const { code, corners: values, segments } = observation;
  if (!observation.available || code === undefined || !values || !segments) {
    return null;
  }
  if (code !== 5 && code !== 10) {
    return { cell, code, values, segments, resolution: 'Not ambiguous' };
  }
  if (
    observation.connectHigh === undefined ||
    (cell.ambiguity === 'center' && observation.center === undefined)
  ) {
    return null;
  }
  const connected = observation.connectHigh ? 'High' : 'Low';
  return {
    cell,
    code,
    values,
    segments,
    resolution: `${connected} corners connected${
      cell.ambiguity === 'center'
        ? ` (center ${formatSampleValue(observation.center!, unit)})`
        : cell.ambiguity === 'decider'
          ? ' (asymptotic decider)'
          : ''
    }`,
  };
}

export function CellDiagram({ cell, unit }: CellDiagramProps) {
  const data = displayData(cell, unit);
  const heading = data
    ? `Cell (${data.cell.cell[0]}, ${data.cell.cell[1]}) · case ${data.code}`
    : 'Cell diagram';

  return (
    <section class='cell-diagram' aria-label='Cell diagram'>
      <h3 class='cell-diagram-heading'>{heading}</h3>
      <svg
        class='cell-diagram-graphic'
        viewBox='0 0 240 240'
        role='img'
        aria-label={
          data
            ? `${heading}; ${data.segments.length} marching-squares segments`
            : cell
              ? 'Selected cell is unavailable'
              : 'No cell selected'
        }
      >
        <rect class='cell-diagram-boundary' x='44' y='44' width='152' height='152' />
        {data ? (
          <>
            {data.segments.map((segment, index) => {
              const start = localPosition(segment[0]);
              const end = localPosition(segment[1]);
              return (
                <g class='cell-diagram-segment' data-segment={index} key={index}>
                  <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
                  <circle class='cell-diagram-crossing' cx={start.x} cy={start.y} r='3' />
                  <circle class='cell-diagram-crossing' cx={end.x} cy={end.y} r='3' />
                </g>
              );
            })}
            {corners.map((corner, index) => {
              const value = data.values[index]!;
              const high = value >= data.cell.threshold;
              const state = high ? 'high' : 'low';
              return (
                <g class={`cell-diagram-corner is-${state}`} data-corner={corner.name} key={corner.name}>
                  <circle cx={corner.x} cy={corner.y} r='4' />
                  <text class='cell-diagram-value' x={corner.x} y={corner.labelY}>
                    {formatSampleValue(value, unit)}
                  </text>
                  <text class='cell-diagram-state' x={corner.x} y={corner.stateY}>
                    {state}
                  </text>
                </g>
              );
            })}
          </>
        ) : (
          <text class='cell-diagram-empty' x='120' y='120'>
            {cell ? 'Cell unavailable' : 'Select a cell'}
          </text>
        )}
      </svg>
      <p class='cell-diagram-summary' aria-live='off'>
        {data
          ? `${data.segments.length} segment${data.segments.length === 1 ? '' : 's'} · ${data.resolution}`
          : cell
            ? 'The selected cell has no available samples.'
            : 'Select a cell to inspect its corners and marching-squares segments.'}
      </p>
    </section>
  );
}
