import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';

import type { SkinView } from '../looks';
import {
  beamLength,
  beamNear,
  beamRefusal,
  bridgeSite,
  jointAllowed,
  longestBeam,
  withBeam,
  type BridgeBeam,
} from '../model/bridge';
import { sceneGrids, type FieldObjectDefinition, type GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { viewCssToWorld, viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { BridgeCrossing } from '../runtime/bridge-grid';
import type { MainController } from './main-controller';
import { SkinLegend } from './skin-legend';

import './bridge-instrument.css';

export const shownBridge = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'bridge' && object.appearance === 'bridge'
    ? object
    : undefined;

const broken = {
  road: 'The road snapped. Put a joint under it.',
  bent: 'A pushed beam buckled. Shorter ones hold more.',
  crushed: 'A pushed beam was crushed. Share its load.',
  pulled: 'A pulled beam tore. Share its load.',
} as const;
/** How the crossing went, and why. */
const verdict = ({ state, cause }: BridgeCrossing): readonly [string, string?] =>
  ({
    drawn: ['Ready to drive'] as const,
    crossing: ['On its way'] as const,
    held: ['It held', 'The next truck is heavier.'] as const,
    broke: ['It broke', cause && broken[cause]] as const,
    folded: ['It folded', 'No beam broke. Brace it with triangles.'] as const,
    gap: ['The truck fell', 'There is a gap in the road.'] as const,
    stuck: ['The truck is stuck', 'It cannot get up the slope.'] as const,
  })[state];

type Joint = readonly [number, number];
const joints = Array.from({ length: 17 * 12 }, (_, k): Joint => [k % 17, Math.floor(k / 17) - 6]).filter(
  ([x, y]) => jointAllowed(x, y),
);
const dragStart = 6;

/** Draws beams from joint to joint and takes them away, and tells how the truck fares. */
export function BridgeInstrument({
  controller,
  grid,
  crossing,
  hand,
  shown,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  crossing: BridgeCrossing;
  /** Only the Hand draws: the other tools act on the picture beneath. */
  hand: boolean;
  shown: SkinView | undefined;
  view: ViewTransform;
}) {
  const pointer = useSignal<ViewPoint | undefined>(undefined),
    from = useSignal<Readonly<{ joint: Joint; css: ViewPoint; dragged: boolean }> | undefined>(undefined);
  /** The bridge of an edit still under way, which the next one builds on. */
  const wanted = useRef<readonly BridgeBeam[] | undefined>(undefined);
  const { cell, span, view: site } = bridgeSite,
    beams = grid.grid.beams ?? [],
    // The picture lies on the grid's nodes, which are whole steps of the world, not on its frame.
    { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    perMetre = (nx * h) / site.width,
    left = (i0 - 0.5) * h - site.left * perMetre,
    level = (j0 + ny - 0.5) * h + site.bottom * perMetre;
  const toCss = (x: number, y: number) =>
      viewWorldToCss(view, {
        x: left + x * perMetre,
        y: level - y * perMetre,
      }),
    toMetres = (css: ViewPoint) => {
      const world = viewCssToWorld(view, css);
      return {
        x: (world.x - left) / perMetre,
        y: (level - world.y) / perMetre,
      };
    },
    scale = view.pixelsPerWorld * perMetre,
    // A finger's width, however far away the bridge is.
    near = Math.max(0.4, 9 / scale);
  const jointAt = ({ x, y }: ViewPoint) =>
    joints.reduce((best, joint) =>
      Math.hypot(cell * joint[0] - x, cell * joint[1] - y) <
      Math.hypot(cell * best[0] - x, cell * best[1] - y)
        ? joint
        : best,
    );
  const change = (edit: (now: readonly BridgeBeam[]) => readonly BridgeBeam[]) => {
    const node = sceneGrids(controller.document.value).find(({ node: { id } }) => id === grid.id)?.node;
    if (!node) {
      return;
    }
    const now = wanted.current ?? node.grid.beams ?? [],
      next = edit(now);
    if (next === now) {
      return;
    }
    wanted.current = next;
    void controller
      .edit([{ kind: 'replace-grid', target: grid.id, grid: { ...node.grid, beams: next } }])
      .catch(() => {
        // The controller reports edit refusal with the rest of the scene's errors.
      })
      .finally(() => {
        if (wanted.current === next) {
          wanted.current = undefined;
        }
      });
  };
  const drawing = from.value !== undefined;
  useEffect(() => {
    if (!drawing) {
      return;
    }
    // Capture runs before the hotkeys, whose Escape would also leave Zen.
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        from.value = undefined;
      }
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [drawing]);

  const at = pointer.value && toMetres(pointer.value),
    start = from.value,
    end = at && jointAt(at),
    beam: BridgeBeam | undefined = start?.dragged && end ? [...start.joint, ...end] : undefined,
    refusal = beam && beamLength(beam) > 0 ? beamRefusal(beams, beam) : undefined,
    aimed = at && !start?.dragged ? beamNear(beams, at.x, at.y, near) : undefined;
  // While a truck is on its way the colours count: nothing covers them.
  const under = crossing.state === 'crossing';
  const line = ([x1, y1, x2, y2]: BridgeBeam) => {
    const a = toCss(cell * x1, cell * y1),
      b = toCss(cell * x2, cell * y2);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  };
  const low = toCss(-1, -9),
    high = toCss(span + 1, 11),
    label = toCss(crossing.truck.x, crossing.truck.y + 3),
    [headline, why] = verdict(crossing);
  const local = (event: PointerEvent & { currentTarget: SVGElement }) => {
    const box = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  return (
    <>
      {hand && (
        <svg class='bridge-drawing' data-bridge-drawing={start ? 'beam' : undefined}>
          {at && !under && !['drawn', 'held'].includes(crossing.state) && (
            <g class='bridge-plan'>
              {beams.map((old) => (
                <line key={old.join()} {...line(old)} />
              ))}
            </g>
          )}
          {at &&
            (!under || start) &&
            joints.map(([x, y]) => {
              const off = start?.dragged
                ? cell * Math.hypot(x - start.joint[0], y - start.joint[1]) - longestBeam
                : Math.hypot(cell * x - at.x, cell * y - at.y) - 5;
              const { x: cx, y: cy } = toCss(cell * x, cell * y);
              return (
                off <= 0.01 && (
                  <circle
                    key={`${x},${y}`}
                    class='bridge-point'
                    data-rock={
                      ((x === 0 || cell * x === span) &&
                        (bridgeSite.anchors as readonly number[]).includes(cell * y)) ||
                      undefined
                    }
                    cx={cx}
                    cy={cy}
                    r={end?.[0] === x && end[1] === y && !aimed ? 6 : 3}
                  />
                )
              );
            })}
          {aimed && <line class='bridge-aimed' data-under={under || undefined} {...line(aimed)} />}
          {beam && beamLength(beam) > 0 && (
            <>
              <line
                class='bridge-new'
                data-refused={refusal ? true : undefined}
                stroke-width={Math.max(5, 0.28 * scale)}
                {...line(beam)}
              />
              <text x={pointer.value!.x} y={pointer.value!.y - 24} data-refused={refusal ? true : undefined}>
                {refusal ?? `${beamLength(beam).toFixed(1).replace('.0', '')} m`}
              </text>
            </>
          )}
          {aimed && !start && !under && (
            <text x={pointer.value!.x} y={pointer.value!.y - 24}>
              Click to remove
            </text>
          )}
          <rect
            data-bridge-valley
            data-aimed={aimed ? true : undefined}
            x={low.x}
            y={high.y}
            width={high.x - low.x}
            height={low.y - high.y}
            onPointerDown={(event) => {
              if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
                return;
              }
              event.stopPropagation();
              if (controller.replacementPending.value || !event.isPrimary) {
                from.value = undefined;
                return;
              }
              event.preventDefault();
              if (event.isTrusted) {
                event.currentTarget.setPointerCapture(event.pointerId);
              }
              const css = local(event);
              pointer.value = css;
              from.value = { joint: jointAt(toMetres(css)), css, dragged: false };
            }}
            onPointerMove={(event) => {
              const css = local(event),
                held = from.value;
              pointer.value = css;
              if (held) {
                event.stopPropagation();
                if (!held.dragged && Math.hypot(css.x - held.css.x, css.y - held.css.y) >= dragStart) {
                  from.value = { ...held, dragged: true };
                }
              }
            }}
            onPointerUp={(event) => {
              const held = from.value;
              if (!held) {
                return;
              }
              event.stopPropagation();
              from.value = undefined;
              // Where the hand is now, which the picture may not show yet.
              const here = toMetres(local(event));
              if (held.dragged) {
                const drawn: BridgeBeam = [...held.joint, ...jointAt(here)];
                if (beamLength(drawn) > 0) {
                  change((now) => (beamRefusal(now, drawn) ? now : withBeam(now, drawn)));
                }
              } else {
                const gone = beamNear(beams, here.x, here.y, near);
                if (gone) {
                  change((now) => now.filter((old) => old.join() !== gone.join()));
                }
              }
              if (event.pointerType !== 'mouse') {
                pointer.value = undefined;
              }
            }}
            onPointerCancel={() => {
              from.value = undefined;
              pointer.value = undefined;
            }}
            onPointerLeave={() => {
              if (!from.value) {
                pointer.value = undefined;
              }
            }}
          />
        </svg>
      )}
      <output class='bridge-truck' style={{ left: `${label.x}px`, top: `${label.y}px` }}>
        {crossing.tonnes} t
      </output>
      <div class='bridge-crossing' data-bridge-state={crossing.state}>
        <strong>{headline}</strong>
        {why && <span>{why}</span>}
        <span>
          Truck <output data-bridge-truck>{crossing.tonnes} t</output>
          {crossing.sag !== undefined && (
            <>
              {' '}
              · Sag <output data-bridge-sag>{crossing.sag} mm</output>
            </>
          )}
        </span>
        <span>
          Most carried{' '}
          <output data-bridge-best>
            {crossing.best === undefined ? 'nothing yet' : `${crossing.best} t`}
          </output>
        </span>
        {shown === 'forces' && <SkinLegend shown={shown} />}
      </div>
    </>
  );
}
