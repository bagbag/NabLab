import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import type { FieldEditOperation } from './field-edits';
import type { PaintedProducer } from './painted-patterns';

/** A wall with a row of equal slits, centred on y 0.5, from one slit up to `most`. */
export const slitRow = { pitch: 0.1, width: 0.025, most: 10 } as const;

/** Where the wall's pieces lie for `count` open slits; the pieces no slit needs are off. */
export function slitRowPieces(count: number) {
  const { pitch, width, most } = slitRow;
  const reach = 0.65;
  const edge = ((count - 1) * pitch + width) / 2 + reach;
  const between = Array.from({ length: most - 1 }, (_, k) => ({
    y: 0.5 + (k - (count - 2) / 2) * pitch,
    size: (pitch - width) / 2,
    enabled: k < count - 1,
  }));
  return [
    { y: 0.5 - edge, size: reach, enabled: true },
    ...between,
    { y: 0.5 + edge, size: reach, enabled: true },
  ].map((piece, k) => ({ id: `wall-${k + 1}`, ...piece }));
}

/** The open slits of such a wall. */
export const slitCount = ({ children }: FieldGroupDefinition) =>
  children.filter(({ enabled }) => enabled).length - 1;

export const setSlits = (count: number): readonly FieldEditOperation[] =>
  slitRowPieces(count).flatMap(({ id, y, enabled }): FieldEditOperation[] => [
    { kind: 'patch-spatial-transform', target: id, patch: { frame: { y } } },
    { kind: 'set-enabled', targets: [id], enabled },
  ]);

/**
 * A glass fibre that comes in from the left at y 0.3, turns down in a quarter circle that starts at x 0.5, and leaves
 * the picture. `span` is the size of the painted square, centred on (0.5, 0.5).
 */
export const fibre = {
  inputY: 0.3,
  bendX: 0.5,
  halfWidth: 0.03,
  depth: 0.5,
  span: 2,
  samples: 193,
} as const;
export const fibreBends = { tight: 0.055, gentle: 0.25 } as const;

/** The fibre's glass, whose edge falls to 0 over two samples, so its outline stays smooth. */
export function fibreGlass(radius: number): PaintedProducer {
  const { inputY, bendX, halfWidth, depth, span, samples } = fibre;
  const step = span / (samples - 1);
  const centerY = inputY + radius;
  const at = Array.from({ length: samples }, (_, i) => 0.5 + span * (i / (samples - 1) - 0.5));
  const values: number[] = [];
  for (const y of at) {
    for (const x of at) {
      const off =
        x < bendX
          ? y - inputY
          : y > centerY
            ? x - bendX - radius
            : Math.sqrt((x - bendX) ** 2 + (y - centerY) ** 2) - radius;
      values.push(depth * Math.max(0, Math.min(1, (halfWidth - Math.abs(off)) / (2 * step) + 0.5)));
    }
  }
  return { kind: 'painted', samples, values };
}

/** The bend's radius, read where the fibre leaves the picture; undefined for another painting. */
export function fibreRadius({ samples, values }: PaintedProducer): number | undefined {
  if (samples !== fibre.samples) {
    return;
  }
  const row = values.slice((samples - 1) * samples);
  const total = row.reduce((sum, value) => sum + value, 0);
  const x = row.reduce((sum, value, i) => sum + value * i, 0) / total / (samples - 1);
  return total > 0 ? Math.round((fibre.span * (x - 0.5) + 0.5 - fibre.bendX) * 200) / 200 : undefined;
}

/** The fibre's glass, if `node` is one. */
export const fibreOf = (node: FieldObjectDefinition) =>
  node.kind === 'field' && node.producer.kind === 'painted' ? fibreRadius(node.producer) : undefined;
