import { formatSampleValue } from '../visuals';
import { panelModel, type FieldLookPanelProps } from './main-controls';

import './xray-panels.css';

const height = 32;

/**
 * Field analytics: the value histogram Auto reads, 64 bins from the observed minimum to maximum of the fixed
 * scene-area statistics grid, so it holds still under pan and zoom. Heights are log counts, since a flat
 * background otherwise flattens every other bin; bins above the threshold take the accent colour.
 */
export function FieldHistogram(props: FieldLookPanelProps) {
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
    threshold = effectivePolicy.threshold;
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
        aria-label={`Value histogram: ${total} samples from ${formatSampleValue(min)} to ${formatSampleValue(max)}, threshold ${formatSampleValue(threshold)}`}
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
        <span>{formatSampleValue(min)}</span>
        <span>threshold {formatSampleValue(threshold)}</span>
        <span>{formatSampleValue(max)}</span>
      </div>
      <small class='xray-histogram-note'>
        Scene area · {total.toLocaleString()} samples · log count
        {props.capturedControls ? ` · t=${formatSampleValue(props.capturedControls.identity.time)}` : ''}
      </small>
    </section>
  );
}
