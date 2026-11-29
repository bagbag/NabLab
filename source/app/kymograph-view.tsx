import { useEffect, useRef } from 'preact/hooks';

import type { ProbeWorkspace } from '../model/field-workspace';
import { fieldPalette, paletteIndexer, type PaletteMapping } from '../palettes';
import {
  interpolateKymographValue,
  kymographRowLimit,
  kymographTimeBracket,
  type KymographRow,
} from './kymograph';
import { writeKymographAngleColor } from './kymograph-scale';

export type KymographColorScale =
  | (PaletteMapping &
      Readonly<{
        palette: string;
        min: number;
        max: number;
        boost: number;
        angular?: false;
      }>)
  | Readonly<{ palette: 'twilight'; angular: true }>;

export function KymographView({
  rows,
  scale,
  line,
}: {
  rows: readonly KymographRow[];
  scale?: KymographColorScale;
  line: NonNullable<ProbeWorkspace['line']>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const palette = scale?.palette,
    angular = scale?.angular === true,
    min = scale && !angular ? scale.min : undefined,
    max = scale && !angular ? scale.max : undefined,
    boost = scale && !angular ? scale.boost : undefined,
    mapping = scale && !angular ? scale.mapping : undefined,
    gamma = scale && !angular ? scale.gamma : undefined,
    reversed = scale && !angular ? scale.reversed : undefined;
  const distance = Math.hypot(line.end[0] - line.start[0], line.end[1] - line.start[1]);
  useEffect(() => {
    const element = canvas.current;
    if (
      !element ||
      !palette ||
      (!angular && (min === undefined || max === undefined || boost === undefined)) ||
      rows.length === 0
    ) {
      return;
    }
    const width = Math.max(1, ...rows.map(({ values }) => values.length)),
      height = Math.min(kymographRowLimit, Math.max(1, rows.length));
    element.width = width;
    element.height = height;
    const context = element.getContext('2d');
    if (!context) {
      return;
    }
    const { rgba } = fieldPalette(palette),
      index =
        !angular && min !== undefined && max !== undefined && boost !== undefined
          ? paletteIndexer(min, max, palette, boost, {
              mapping: mapping ?? 'linear',
              gamma: gamma ?? 1,
              reversed: reversed ?? false,
            })
          : undefined,
      image = context.createImageData(width, height);
    const firstTime = rows[0]!.time,
      lastTime = rows.at(-1)!.time;
    let nextRow = 0;
    for (let row = 0; row < height; row++) {
      const time = height <= 1 ? lastTime : firstTime + ((lastTime - firstTime) * row) / (height - 1);
      const bracket = kymographTimeBracket(rows, time, nextRow),
        before = rows[bracket.before]!,
        after = rows[bracket.after]!;
      nextRow = bracket.after;
      for (let x = 0; x < width; x++) {
        const beforeValue = before.values[x],
          afterValue = after.values[x],
          value = interpolateKymographValue(beforeValue, afterValue, bracket.fraction, angular);
        if (value === null || value === undefined || !Number.isFinite(value)) {
          continue;
        }
        const target = (row * width + x) * 4;
        if (angular) {
          writeKymographAngleColor(value, rgba, image.data, target);
        } else {
          const source = index!(value) * 4;
          image.data[target] = rgba[source]!;
          image.data[target + 1] = rgba[source + 1]!;
          image.data[target + 2] = rgba[source + 2]!;
        }
        image.data[target + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }, [rows, palette, angular, min, max, boost, mapping, gamma, reversed]);

  return (
    <figure class='kymograph' aria-label='Line probe over time'>
      <canvas
        ref={canvas}
        id='field-probe-kymograph'
        role='img'
        aria-label='Space-time view of the line probe; position runs left to right, time runs top to bottom'
        data-rows={rows.length}
        data-first-time={rows[0]?.time}
        data-last-time={rows.at(-1)?.time}
      />
      <div class='kymograph-time-axis' aria-label='Scene time axis'>
        <span>Oldest · {rows[0]!.time.toFixed(2)} s at top</span>
        <span>Newest · {rows.at(-1)!.time.toFixed(2)} s at bottom</span>
        <span>Elapsed · {(rows.at(-1)!.time - rows[0]!.time).toFixed(2)} s</span>
      </div>
      <div class='kymograph-distance-axis' aria-label='Distance along accepted line'>
        <span>0</span>
        <span>Distance along line · {distance.toFixed(2)} world units</span>
        <span>{distance.toFixed(2)}</span>
      </div>
    </figure>
  );
}
