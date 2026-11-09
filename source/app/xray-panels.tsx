import { sourceColorHex } from '../colors';
import type { FieldObjectDefinition } from '../model/field-document';
import type { AmplitudeUnit, ScalarUnit } from '../model/field-output';
import { contributionRows, type FieldPointContributions } from '../runtime/field-contributions';
import type { SpatialRuntimeState } from '../runtime/spatial-state';
import { formatSampleValue } from '../visuals';
import { panelModel, type FieldLookPanelProps } from './main-controls';

import './xray-panels.css';

const height = 32;

/**
 * Field analytics: the value histogram Auto reads, 64 bins from the observed minimum to maximum of the fixed
 * scene-area statistics grid, so it holds still under pan and zoom. Heights are log counts, since a flat
 * background otherwise flattens every other bin; bins above the threshold take the accent colour.
 */
export function FieldHistogram(props: FieldLookPanelProps & { unit?: ScalarUnit | AmplitudeUnit }) {
  const { unit } = props;
  const m = panelModel(props);
  const { statistics, effectivePolicy } = m;
  const histogram = statistics?.histogram;
  if (
    m.view.kind !== 'scalar' ||
    !effectivePolicy ||
    !histogram ||
    statistics.min === undefined ||
    statistics.max === undefined
  ) {
    return null;
  }
  const { min, max } = statistics,
    span = max - min,
    bins = histogram.length,
    threshold = m.capturedLevel ?? effectivePolicy.threshold;
  const counts = Array.from(histogram),
    total = counts.reduce((sum, count) => sum + count, 0),
    scale = Math.log1p(Math.max(1, ...counts));
  // Where the threshold sits along the bins; outside the observed range it has no place on the chart.
  const position = span > 0 ? (threshold - min) / span : undefined;
  const marked = position !== undefined && position >= 0 && position <= 1;
  return (
    <section class='xray-histogram' aria-label='Field analytics'>
      <h3>Field analytics</h3>
      <svg
        class='xray-histogram-chart'
        viewBox={`0 0 ${bins} ${height}`}
        preserveAspectRatio='none'
        role='img'
        aria-label={`Value histogram: ${total} samples from ${formatSampleValue(min, unit)} to ${formatSampleValue(max, unit)}, threshold ${formatSampleValue(threshold, unit)}`}
      >
        {counts.map((count, bin) => {
          const barHeight = (height * Math.log1p(count)) / scale;
          const center = min + ((bin + 0.5) / bins) * span;
          return (
            <rect
              key={bin}
              class={center >= threshold ? 'is-above' : undefined}
              x={bin + 0.1}
              y={height - barHeight}
              width={0.8}
              height={barHeight}
            />
          );
        })}
        {marked && (
          <line
            class='xray-histogram-threshold'
            data-position={position}
            x1={position * bins}
            x2={position * bins}
            y1={0}
            y2={height}
            vector-effect='non-scaling-stroke'
          />
        )}
      </svg>
      <div class='xray-histogram-axis'>
        <span>{formatSampleValue(min, unit)}</span>
        <span>threshold {formatSampleValue(threshold, unit)}</span>
        <span>{formatSampleValue(max, unit)}</span>
      </div>
      <small class='xray-histogram-note'>
        Scene area · {total.toLocaleString()} samples · log count
        {props.capturedControls ? ` · t=${formatSampleValue(props.capturedControls.identity.time)}` : ''}
      </small>
    </section>
  );
}

/**
 * What each source adds at the point probe (fx-toqsa), in Sources order. Linear roots: the rows plus Group offsets
 * make the Total. Max, min, product and rss roots: each source's own value, not shares. The Group offsets row
 * is hidden when it rounds to zero. A source a merge removed has no row. Names and colours come from the live sources; a deleted one keeps its object id.
 */
export function PointContributions({
  contributions,
  sources,
  poses,
  unit,
}: {
  contributions: FieldPointContributions | null;
  sources: readonly FieldObjectDefinition[];
  poses?: SpatialRuntimeState['poses'];
  unit?: ScalarUnit | AmplitudeUnit;
}) {
  if (!contributions?.terms.length) {
    return null;
  }
  const { terms, groupOffsets, marked, additive, method, value } = contributions;
  return (
    <section class='xray-contributions' aria-label='Contributions' data-method={method ?? undefined}>
      <h3>Contributions</h3>
      <ul>
        {contributionRows(terms, poses).map(({ object, value }) => {
          const source = sources.find((node) => node.id === object);
          return (
            <li key={object} class={object === marked ? 'is-marked' : undefined} data-object={object}>
              <i
                class='xray-contribution-swatch'
                style={{
                  background: source
                    ? sourceColorHex({ id: source.id, color: 'color' in source ? source.color : undefined })
                    : '#7c8aa3',
                }}
              />
              <span>{source?.name ?? object}</span>
              <output data-value={value ?? undefined}>
                {value === null ? '–' : formatSampleValue(value, unit)}
              </output>
            </li>
          );
        })}
        {groupOffsets !== null && formatSampleValue(groupOffsets, unit) !== formatSampleValue(0, unit) && (
          <li data-object='group-offsets'>
            <span>Group offsets</span>
            <output data-value={groupOffsets}>{formatSampleValue(groupOffsets, unit)}</output>
          </li>
        )}
        {additive && value !== null && (
          <li class='is-total' data-object='total'>
            <span>Total</span>
            <output data-value={value}>{formatSampleValue(value, unit)}</output>
          </li>
        )}
      </ul>
      {!additive && (
        <small class='xray-contributions-note'>Each source's own value, not shares of the total.</small>
      )}
    </section>
  );
}
