import { useSignal } from '@preact/signals';

import type { FieldDistanceAccuracy } from '../model/field-document';
import {
  fieldRefKey,
  readsPhase,
  type AmplitudeUnit,
  type FieldRef,
  type ScalarSelection,
  type ScalarUnit,
} from '../model/field-output';
import type { ProbeWorkspace } from '../model/field-workspace';
import { kindOf, typeOf } from '../model/quantity';
import type { ScalarObservation } from '../model/scalar-probes';
import { formatSampleUnit, formatSampleValue } from '../visuals';
import { numberBox, parseControlNumber, stepOnArrow } from './control-fields';
import { angularPlotCrossesSeam, type KymographRow } from './kymograph';
import { KymographView, type KymographColorScale } from './kymograph-view';
import { typedStep } from './number-step';

import './field-probe-panel.css';

export type FieldProbeProfile = Readonly<{
  time: number;
  generation: ScalarObservation['generation'];
  /** Null entries are unavailable samples and render as visible gaps in the profile. */
  values: readonly (number | null)[];
  /** The line's few previous profiles, oldest first; drawn as fading ghosts behind this one. */
  ghosts?: readonly FieldProbeProfile[];
}>;
export type FieldProbePanelProps = Readonly<{
  probes: ProbeWorkspace;
  /** What a probe's view shows now: probes read their view's output. */
  outputOf: (view: number, role: 'point' | 'line') => FieldRef | undefined;
  readingsOf?: (view: number) => readonly FieldRef<ScalarSelection>[];
  labelOf?: (ref: FieldRef) => string;
  pointReadings?: ReadonlyMap<string, ScalarObservation>;
  /** Why a phase-reading probe has no value on its current output, or null when available. */
  phaseUnavailableNoteOf?: (ref: FieldRef) => string | null;
  /** Units of an output's values; omitted reads as unit-blind. */
  unitsOf?: (ref: FieldRef | undefined) => ScalarUnit | AmplitudeUnit | undefined;
  outputDistanceAccuracy?: (ref: FieldRef) => FieldDistanceAccuracy | undefined;
  /** Which slice an output's orbitals are, appended to its label; omitted or undefined adds nothing. */
  sliceOf?: (ref: FieldRef) => string | undefined;
  pointReading: ScalarObservation | null;
  lineReading: FieldProbeProfile | null;
  lineHistory?: readonly KymographRow[];
  readLineKymographScale?: () => KymographColorScale | undefined;
  lineKymographLine?: NonNullable<ProbeWorkspace['line']>;
  pointHistory: readonly ScalarObservation[];
  currentGeneration: ScalarObservation['generation'] | null;
  canCapture: boolean;
  canCaptureLoop?: boolean;
  onPointChange: (point: ProbeWorkspace['point']) => void;
  onLineChange: (line: ProbeWorkspace['line']) => void;
  onRecordingChange: (recording: boolean) => void;
  onCapture: () => void;
  onClear: () => void;
}>;

type ProjectionInfo =
  | Readonly<{ supported: true; label: string }>
  | Readonly<{ supported: false; label: string }>;

function projectionInfo(ref: FieldRef, sliceOf?: (ref: FieldRef) => string | undefined): ProjectionInfo {
  const info = scalarProjectionInfo(ref),
    slice = info.supported && sliceOf?.(ref);
  return slice ? { ...info, label: `${info.label} · ${slice}` } : info;
}
function scalarProjectionInfo(ref: FieldRef): ProjectionInfo {
  if (kindOf(ref) === 'complex') {
    return { supported: false, label: 'Unsupported numeric probe projection: complex amplitude' };
  }
  if (kindOf(ref) === 'vector') {
    return { supported: false, label: 'Unsupported numeric probe projection: velocity vector' };
  }
  if (ref.output === 'value') {
    return {
      supported: true,
      label: ref.derive?.[0].op === 'shape-influence' ? 'shape as influence' : 'scalar value',
    };
  }
  if (ref.output === 'density') {
    return { supported: true, label: 'density' };
  }
  if (ref.output === 'named') {
    return {
      supported: true,
      label: ref.derive?.[0].op === 'direction' ? `${ref.name} direction` : ref.name,
    };
  }
  if (ref.output === 'velocity' && ref.derive) {
    return {
      supported: true,
      label:
        ref.derive[0].op === 'magnitude'
          ? 'velocity magnitude'
          : ref.derive[0].op === 'direction'
            ? 'velocity direction'
            : `velocity ${ref.derive[0].op}`,
    };
  }
  if (!ref.derive) {
    return { supported: false, label: 'Unsupported numeric probe projection: unprojected scalar output' };
  }
  switch (ref.derive[0].op) {
    case 'density':
      return { supported: true, label: 'amplitude projected to density' };
    case 'density-influence':
      return { supported: true, label: 'density as influence' };
    case 'phase':
      return { supported: true, label: 'amplitude projected to phase' };
    case 'signed-amplitude':
      return {
        supported: true,
        label: `amplitude projected at ${formatSampleValue(ref.derive[0].referencePhase)} rad`,
      };
  }
}

function Coordinate({
  id,
  label,
  value,
  change,
}: {
  id: string;
  label: string;
  value: number;
  change: (value: number) => void;
}) {
  const draft = useSignal<string | null>(null);
  return (
    <label class='field-probe-coordinate'>
      {label}
      <input
        id={id}
        {...numberBox}
        aria-valuenow={value}
        step={typedStep({}, draft.value ?? '', value).step}
        value={draft.value ?? String(value)}
        onKeyDown={stepOnArrow}
        onInput={(event) => {
          const input = event.currentTarget as HTMLInputElement;
          draft.value = input.value;
          const next = parseControlNumber(input.value);
          if (next !== null) {
            change(next);
          }
        }}
        onBlur={() => {
          draft.value = null;
        }}
      />
    </label>
  );
}

function stamp(
  reading: Pick<ScalarObservation, 'time' | 'generation'>,
  current: ScalarObservation['generation'] | null,
) {
  const earlier =
    current !== null &&
    (current.session !== reading.generation.session ||
      current.document !== reading.generation.document ||
      current.update !== reading.generation.update);
  const status = current === null ? ' · current field unavailable' : earlier ? ' · earlier field' : '';
  return `${reading.time.toFixed(2)} s${status}`;
}

export function ProbePlot({
  id,
  title,
  samples,
  xLabel,
  unit,
  angular = false,
  ghosts = [],
}: {
  id: string;
  title: string;
  samples: readonly Readonly<{ x: number; value: number | null }>[];
  xLabel: string;
  unit?: ScalarUnit | AmplitudeUnit;
  angular?: boolean;
  /** Earlier profiles on the same samples, oldest first; they share the scale. */
  ghosts?: readonly (readonly (number | null)[])[];
}) {
  if (!samples.length) {
    return null;
  }
  const kept = ghosts.filter((ghost) => ghost.length === samples.length);
  const finiteOf = (values: readonly (number | null)[]) =>
    values.flatMap((value) => (value !== null && Number.isFinite(value) ? [value] : []));
  const finite = finiteOf(samples.map(({ value }) => value));
  if (!finite.length) {
    return (
      <figure class='field-probe-plot'>
        <figcaption>
          {title}
          <span>Unavailable</span>
        </figcaption>
        <svg
          id={id}
          viewBox='0 0 320 112'
          role='img'
          aria-label={`${title}, no valid samples`}
          data-count='0'
          data-gaps={samples.length}
        />
        <p class='field-probe-empty'>No valid samples</p>
        <p class='field-probe-axis'>{xLabel}</p>
      </figure>
    );
  }
  const scale = [...finite, ...kept.flatMap(finiteOf)];
  const min = angular ? -Math.PI : Math.min(...scale),
    max = angular ? Math.PI : Math.max(...scale);
  const firstX = samples[0].x,
    lastX = samples.at(-1)!.x;
  const place = (x: number, value: number | null) =>
    value === null || !Number.isFinite(value)
      ? null
      : {
          x: firstX === lastX ? 160 : 8 + ((x - firstX) / (lastX - firstX)) * 304,
          y: max === min ? 56 : 104 - ((value - min) / (max - min)) * 96,
        };
  const runsOf = (
    coords: readonly ({ x: number; y: number } | null)[],
    values: readonly (number | null)[],
  ) => {
    const paths: string[] = [];
    let run: string[] = [];
    for (const [index, point] of coords.entries()) {
      const previous = values[index - 1],
        value = values[index];
      if (
        angular &&
        run.length > 0 &&
        previous !== null &&
        value !== null &&
        angularPlotCrossesSeam(previous, value)
      ) {
        paths.push(run.join(' '));
        run = [];
      }
      if (!point) {
        if (run.length) {
          paths.push(run.join(' '));
        }
        run = [];
      } else {
        run.push(`${point.x},${point.y}`);
      }
    }
    if (run.length) {
      paths.push(run.join(' '));
    }
    return paths;
  };
  const values = samples.map(({ value }) => value),
    coords = samples.map(({ x, value }) => place(x, value)),
    paths = runsOf(coords, values);
  const latest = coords.findLast((point) => point !== null);
  return (
    <figure class='field-probe-plot'>
      <figcaption>
        {title}
        <span>
          {angular ? '−π … π rad' : `${formatSampleValue(min, unit)} … ${formatSampleValue(max, unit)}`}
        </span>
      </figcaption>
      <svg
        id={id}
        viewBox='0 0 320 112'
        role='img'
        aria-label={title}
        data-count={finite.length}
        data-gaps={samples.length - finite.length}
        data-ghosts={kept.length}
      >
        <title>
          {angular
            ? `${title}, angular values from −π to π radians`
            : `${title}, values ${formatSampleValue(min, unit)} to ${formatSampleValue(max, unit)}`}
        </title>
        <line x1='8' y1='104' x2='312' y2='104' stroke='#35455e' />
        {kept.map((ghost, age) =>
          runsOf(
            ghost.map((value, index) => place(samples[index].x, value)),
            ghost,
          ).map((points, index) => (
            <polyline
              key={`ghost-${age}-${index}`}
              class='field-probe-ghost'
              points={points}
              fill='none'
              stroke='#72c9b1'
              stroke-width='1.5'
              stroke-opacity={(0.55 * (age + 1)) / (kept.length + 1)}
            />
          )),
        )}
        {paths.map((points, index) => (
          <polyline key={index} points={points} fill='none' stroke='#72c9b1' stroke-width='2' />
        ))}
        {latest && <circle cx={latest.x} cy={latest.y} r='3' fill='#f8bc70' />}
      </svg>
      <p class='field-probe-axis'>{xLabel}</p>
    </figure>
  );
}

export function LineProbePicker({
  line,
  choices,
  labelOf,
  change,
}: {
  line: NonNullable<ProbeWorkspace['line']>;
  choices: readonly FieldRef<ScalarSelection>[];
  labelOf: (ref: FieldRef) => string;
  change: (line: NonNullable<ProbeWorkspace['line']>) => void;
}) {
  if (choices.length < 2) {
    return null;
  }
  return (
    <label>
      Line probe reads
      <select
        value={line.quantity ? fieldRefKey(line.quantity) : ''}
        onChange={(event) => {
          const quantity = choices.find((ref) => fieldRefKey(ref) === event.currentTarget.value);
          const { quantity: _previous, ...geometry } = line;
          change(quantity ? { ...geometry, quantity } : geometry);
        }}
      >
        <option value=''>Follow first · {labelOf(choices[0]!)}</option>
        {choices.map((quantity) => {
          const key = fieldRefKey(quantity);
          return (
            <option key={key} value={key}>
              {labelOf(quantity)}
            </option>
          );
        })}
      </select>
    </label>
  );
}

export function FieldProbePanel(props: FieldProbePanelProps) {
  const { probes, pointReading, lineReading, pointHistory, currentGeneration } = props;
  const point = probes.point,
    line = probes.line,
    pointOutput = point && props.outputOf(point.view, 'point'),
    lineOutput = line && props.outputOf(line.view, 'line'),
    pointNote = pointOutput && readsPhase(pointOutput) ? props.phaseUnavailableNoteOf?.(pointOutput) : null,
    lineNote = lineOutput && readsPhase(lineOutput) ? props.phaseUnavailableNoteOf?.(lineOutput) : null,
    pointUnit = props.unitsOf?.(pointOutput || undefined),
    pointDistanceAccuracy = pointOutput && props.outputDistanceAccuracy?.(pointOutput),
    lineUnit = props.unitsOf?.(lineOutput || undefined),
    pointProjection = pointOutput ? projectionInfo(pointOutput, props.sliceOf) : null,
    lineProjection = lineOutput ? projectionInfo(lineOutput, props.sliceOf) : null,
    pointLabel =
      pointNote ?? (pointDistanceAccuracy ? `${pointDistanceAccuracy} signed depth` : pointProjection?.label),
    lineLabel = lineNote ?? lineProjection?.label,
    hasSupportedProbe = !!(
      ((pointProjection?.supported ?? false) && !pointNote) ||
      ((lineProjection?.supported ?? false) && !lineNote)
    ),
    hasRecordedPoint =
      !!pointNote && pointHistory.some(({ value }) => value !== null && Number.isFinite(value)),
    hasValidLineHistory =
      !!props.lineHistory?.length &&
      (!lineNote ||
        props.lineHistory.some((row) =>
          row.values.some((value) => value !== null && Number.isFinite(value)),
        ));
  const lineKymographScale =
    lineProjection?.supported && hasValidLineHistory ? props.readLineKymographScale?.() : undefined;
  const pointChoices = point ? (props.readingsOf?.(point.view) ?? []) : [];
  const lineChoices = line ? (props.readingsOf?.(line.view) ?? []) : [];
  const labelOf = (quantity: FieldRef) =>
    props.labelOf?.(quantity) ?? projectionInfo(quantity, props.sliceOf).label;
  return (
    <section class='field-probe-panel' aria-label='Numeric probes'>
      <h2>Numeric probes</h2>
      <p class='field-probe-output'>
        Point: {pointLabel ?? 'not configured'} · Line: {lineLabel ?? 'not configured'}
      </p>
      <div class='field-probe-toolbar'>
        <button
          type='button'
          id='field-probe-capture'
          disabled={!props.canCaptureLoop && (!props.canCapture || !hasSupportedProbe)}
          onClick={props.onCapture}
        >
          Refresh readings
        </button>
        <label class='field-probe-check'>
          <input
            id='field-probe-record'
            type='checkbox'
            checked={probes.recording}
            disabled={!point || !pointProjection?.supported || (!!pointNote && !probes.recording)}
            onChange={(event) => props.onRecordingChange((event.currentTarget as HTMLInputElement).checked)}
          />
          Record point{pointChoices.length > 1 && pointOutput ? ' · ' + labelOf(pointOutput) : ''}
        </label>
        <button type='button' id='field-probe-clear' disabled={!point && !line} onClick={props.onClear}>
          Clear measurements
        </button>
      </div>
      {point && (
        <div class='field-probe-section'>
          <h3>Point · {pointLabel}</h3>
          <div class='field-probe-coordinates'>
            <Coordinate
              id='field-probe-point-x'
              label='Point X'
              value={point.position[0]}
              change={(x) => props.onPointChange({ ...point, position: [x, point.position[1]] })}
            />
            <Coordinate
              id='field-probe-point-y'
              label='Point Y'
              value={point.position[1]}
              change={(y) => props.onPointChange({ ...point, position: [point.position[0], y] })}
            />
          </div>
          <output
            id='field-probe-point-reading'
            data-value={pointProjection!.supported && !pointNote ? pointReading?.value : undefined}
            data-update={pointProjection!.supported ? pointReading?.generation.update : undefined}
          >
            {!pointProjection!.supported
              ? pointProjection!.label
              : pointNote
                ? pointNote
                : pointReading
                  ? pointReading.value === null
                    ? `Unavailable · ${stamp(pointReading, currentGeneration)}`
                    : `Value ${formatSampleValue(pointReading.value, pointUnit, 'preserve-nonzero')}${formatSampleUnit(pointUnit)} · ${stamp(pointReading, currentGeneration)}`
                  : 'No point capture'}
          </output>
          {pointChoices.length > 1 && (
            <dl class='field-probe-values' aria-label='Drawn point readings'>
              {pointChoices.map((quantity) => {
                const key = fieldRefKey(quantity);
                const sample = props.pointReadings?.get(key);
                const unavailable = props.phaseUnavailableNoteOf?.(quantity) != null;
                const unit = props.unitsOf?.(quantity);
                return (
                  <div key={key}>
                    <dt>{labelOf(quantity)}</dt>
                    <dd>
                      {unavailable || sample?.value == null
                        ? 'Unavailable'
                        : `${formatSampleValue(sample.value, unit, 'preserve-nonzero')}${formatSampleUnit(unit)}`}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
          {pointProjection!.supported && !pointNote && !pointReading && (
            <p class='field-probe-validity'>No point capture is committed.</p>
          )}
        </div>
      )}
      {line && (
        <div class='field-probe-section'>
          <h3>Line · {lineLabel}</h3>
          <div class='field-probe-coordinates'>
            {([line.start, line.end] as const).flatMap((position, endpoint) =>
              ([0, 1] as const).map((axis) => {
                const label = `${endpoint === 0 ? 'Start' : 'End'} ${axis === 0 ? 'X' : 'Y'}`;
                return (
                  <Coordinate
                    key={`${endpoint}-${axis}`}
                    id={`field-probe-line-${endpoint}-${axis}`}
                    label={label}
                    value={position[axis]}
                    change={(next) => {
                      const changed: [number, number] = [...position];
                      changed[axis] = next;
                      props.onLineChange(
                        endpoint === 0 ? { ...line, start: changed } : { ...line, end: changed },
                      );
                    }}
                  />
                );
              }),
            )}
          </div>
          <LineProbePicker line={line} choices={lineChoices} labelOf={labelOf} change={props.onLineChange} />
          <output id='field-probe-line-reading'>
            {!lineProjection!.supported
              ? lineProjection!.label
              : lineNote
                ? lineNote
                : lineReading
                  ? stamp(lineReading, currentGeneration)
                  : 'No profile capture'}
          </output>
          {lineProjection!.supported && !lineNote && lineReading && (
            <ProbePlot
              id='field-probe-line-profile'
              title='Line profile'
              samples={lineReading.values.map((value, index) => ({ x: index, value }))}
              xLabel='Start → end'
              unit={lineUnit}
              angular={typeOf(lineOutput!) === 'angle'}
              ghosts={lineReading.ghosts?.map((ghost) => ghost.values)}
            />
          )}
          {lineProjection!.supported &&
            hasValidLineHistory &&
            props.lineHistory?.length &&
            lineKymographScale &&
            props.lineKymographLine && (
              <KymographView
                rows={props.lineHistory}
                scale={lineKymographScale}
                line={props.lineKymographLine}
              />
            )}
        </div>
      )}
      <div class='field-probe-plots'>
        {pointProjection?.supported && (!pointNote || hasRecordedPoint) && (
          <ProbePlot
            id='field-probe-point-history'
            title='Point recording'
            samples={pointHistory.map((sample) => ({ x: sample.time, value: sample.value }))}
            xLabel='Time (s)'
            unit={pointUnit}
            angular={typeOf(pointOutput!) === 'angle'}
          />
        )}
        {pointProjection?.supported && (!pointNote || hasRecordedPoint) && pointHistory.length > 0 && (
          <p class='field-probe-validity'>
            History spans {pointHistory[0].time.toFixed(2)}–{pointHistory.at(-1)!.time.toFixed(2)} s (
            {pointHistory.length} committed readings).
          </p>
        )}
      </div>
    </section>
  );
}
