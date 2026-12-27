import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { treeBuild } from '../model/tree';
import { treeSite } from '../model/tree-scene';
import { viewCssToWorld, viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { TreeEnd, TreeReading } from '../runtime/tree-grid';
import type { MainController } from './main-controller';
import { SkinLegend } from './skin-legend';

import './tree-instrument.css';

export const shownTree = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'tree' && object.appearance === 'tree'
    ? object
    : undefined;

const speed = (metres: number) => `${Math.round(3.6 * metres)} km/h`;
const names = {
  branch: 'A branch broke',
  crown: 'The crown broke off',
  trunk: 'The trunk snapped',
  roots: 'The roots gave way',
} as const;
const parts = { branch: 'Branch', crown: 'Crown', trunk: 'Trunk', roots: 'Roots' } as const;
const how = ({ what, pulled, gust, high }: TreeEnd) =>
  `${parts[what]} ${pulled ? 'by hand' : `at ${speed(gust)}`}${what === 'roots' ? '' : `, ${Math.max(1, Math.round(high))} m up`}`;

/** The hand on a branch, how near branches, trunk and roots are to their end, and what gave way. */
export function TreeInstrument({
  controller,
  grid,
  reading: { storm, gust, load, ends, down, held },
  hand,
  shown,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: TreeReading;
  /** Only the Hand pulls: the other tools act on the picture beneath. */
  hand: boolean;
  shown: SkinView | undefined;
  view: ViewTransform;
}) {
  const pointer = useSignal<ViewPoint | undefined>(undefined),
    { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    perMetre = (nx * h) / treeSite.width,
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, {
        x: (i0 - 0.5) * h + (x + treeSite.trunk) * perMetre,
        y: (j0 + ny - 0.5) * h - (y + treeSite.ground) * perMetre,
      }),
    { wide, high: top } = treeBuild,
    low = toCss(-wide / 2 - 1, 0.5),
    high = toCss(wide / 2 + 1 + (storm ? 3 : 0), top + 0.5),
    at = held && toCss(held.x, held.y);
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect(),
      css = { x: event.clientX - box.left, y: event.clientY - box.top },
      { x, y } = viewCssToWorld(view, css);
    pointer.value = holds ? css : undefined;
    controller.holdBall(grid.id, [x, y], holds);
  };
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  const last = ends.at(-1);
  return (
    <>
      {hand && !down && (
        <div
          class='tree-reach'
          data-tree-reach
          style={{
            left: `${low.x}px`,
            top: `${high.y}px`,
            width: `${high.x - low.x}px`,
            height: `${low.y - high.y}px`,
          }}
          onPointerDown={(event) => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
              return;
            }
            event.stopPropagation();
            if (!event.isPrimary) {
              return;
            }
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            hold(event, true);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.stopPropagation();
              hold(event, true);
            }
          }}
          onLostPointerCapture={(event) => hold(event, false)}
        />
      )}
      {at && pointer.value && (
        <svg class='tree-rope'>
          <line x1={at.x} y1={at.y} x2={pointer.value.x} y2={pointer.value.y} />
          <circle cx={at.x} cy={at.y} r='6' />
        </svg>
      )}
      <div class='tree-state' data-tree-state={last?.what ?? (storm ? 'storm' : 'calm')}>
        <strong>{last ? names[last.what] : storm ? 'It holds' : 'A light breeze'}</strong>
        {ends.map((one) => (
          <span key={one.what}>{how(one)}</span>
        ))}
        <span>
          Wind now <output data-tree-gust={gust.toFixed(1)}>{speed(gust)}</output>
        </span>
        <dl>
          {(['branches', 'trunk', 'roots'] as const).map((part) => (
            <div key={part} data-near={load[part] > 0.8 || undefined}>
              <dt>{part}</dt>
              <dd>
                <i style={{ width: `${100 * load[part]}%` }} />
              </dd>
            </div>
          ))}
        </dl>
        <small>Load, up to where it gives way</small>
        {shown && <SkinLegend shown={shown} />}
      </div>
    </>
  );
}
