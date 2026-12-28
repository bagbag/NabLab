import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import {
  crateSize,
  forceScale,
  isCrate,
  mostTrim,
  onCrate,
  shipQuay,
  shipTonnes,
  shipView,
  stormLasts,
} from '../model/ship';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { ShipReading } from '../runtime/ship-grid';
import type { MainController } from './main-controller';

import './sand-instrument.css';
import './ship-instrument.css';

export const shownShip = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'ship' && object.appearance === 'ship'
    ? object
    : undefined;

const tonnes = (mass: number) => `${Math.round(shipTonnes(mass))} t`,
  trimOf = (degrees: number) => {
    const size = Math.abs(degrees).toFixed(1);
    return size === '0.0' ? '0.0°' : `${size}° ${degrees > 0 ? 'by the bow' : 'by the stern'}`;
  };
/** The size of a label beside an arrow, in lengths. */
const label = { aside: 0.09, wide: 1, half: 0.09 } as const;
/** Where the names of the two arrows go: beside their tips, but clear of the crates in the ship. */
function labelsOf({ weight, lift, places, crane }: ShipReading) {
  const beside = (x: number) =>
      places.filter(
        (place, k) =>
          isCrate(place) &&
          place.x > shipQuay.width &&
          !(crane.holds && k === crane.crate) &&
          place.x + 0.7 * crateSize > x &&
          place.x - 0.7 * crateSize < x + label.aside + label.wide,
      ),
    away = 0.7 * crateSize + label.half;
  return {
    weight: {
      x: weight.x + label.aside,
      y: Math.max(weight.y + forceScale * weight.mass, ...beside(weight.x).map(({ y }) => y + away)),
    },
    lift: {
      x: lift.x + label.aside,
      y: Math.min(lift.y - forceScale * lift.mass, ...beside(lift.x).map(({ y }) => y - away)),
    },
  };
}

const recordKey = 'nablab-ship-record';
const keptRecord = () => {
  try {
    return Number(localStorage.getItem(recordKey)) || 0;
  } catch {
    return 0;
  }
};

/** The hand that carries crates, the names of the two forces, and the readings. */
export function ShipInstrument({
  controller,
  grid,
  reading,
  shown,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: ShipReading;
  shown: SkinView | undefined;
  /** Only the Hand carries: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const used = useSignal(false),
    over = useSignal(false),
    kept = useSignal(keptRecord()),
    area = useRef<HTMLDivElement>(null),
    { load, lean, trim, draught, flood, state, weathered, failed, record, places, crane, weight, lift } =
      reading,
    { i0, j0, nx, h } = gridLattice(grid.grid, grid.frame),
    perLength = (nx * h) / shipView.width,
    left = (i0 - 0.5) * h,
    top = (j0 - 0.5) * h,
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, { x: left + x * perLength, y: top + y * perLength }),
    low = toCss(0, 0),
    high = toCss(shipView.width, shipView.height);
  const worldOf = (event: PointerEvent) => {
    const box = area.current!.parentElement!.getBoundingClientRect();
    return viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
  };
  const grips = (event: PointerEvent) => {
    const { x, y } = worldOf(event);
    return places.some((place) => onCrate(place, (x - left) / perLength, (y - top) / perLength));
  };
  const best = Math.max(record, kept.value);
  useEffect(() => {
    if (record > kept.value) {
      kept.value = record;
      try {
        localStorage.setItem(recordKey, String(record));
      } catch {
        // Without storage the record lasts as long as the page.
      }
    }
  }, [record, kept]);
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  // Beside the stock and the resting hook.
  const first = toCss(3.45, 0.35),
    labels = labelsOf(reading),
    down = toCss(labels.weight.x, labels.weight.y),
    up = toCss(labels.lift.x, labels.lift.y);
  return (
    <>
      {hand && !used.value && (
        <span class='sand-grip' style={{ left: `${first.x}px`, top: `${first.y}px` }}>
          Drag a crate aboard
        </span>
      )}
      {hand && (
        <div
          ref={area}
          class='sand-reach ship-reach'
          data-ship-reach
          data-over={over.value || crane.crate !== undefined || undefined}
          style={{
            left: `${low.x}px`,
            top: `${low.y}px`,
            width: `${high.x - low.x}px`,
            height: `${high.y - low.y}px`,
          }}
          onPointerDown={(event) => {
            if (
              event.button ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              !grips(event)
            ) {
              return;
            }
            event.stopPropagation();
            if (!event.isPrimary) {
              return;
            }
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            used.value = true;
            const { x, y } = worldOf(event);
            controller.holdBall(grid.id, [x, y], true);
          }}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
              over.value = grips(event);
              return;
            }
            event.stopPropagation();
            const { x, y } = worldOf(event);
            controller.holdBall(grid.id, [x, y], true);
          }}
          onLostPointerCapture={() => controller.holdBall(grid.id, [0, 0], false)}
        />
      )}
      <span class='ship-force' data-ship-weight style={{ left: `${down.x}px`, top: `${down.y}px` }}>
        Weight {tonnes(weight.mass)}
      </span>
      <span class='ship-force' data-ship-lift style={{ left: `${up.x}px`, top: `${up.y}px` }}>
        Buoyancy {tonnes(lift.mass)}
      </span>
      <div class='sand-load ship-load'>
        <span>Load</span>
        <output data-ship-load>{tonnes(load)}</output>
        <span>Draught</span>
        <output data-ship-draught>{Math.max(0, draught).toFixed(1)} m</output>
        <span>Trim</span>
        <output data-ship-lean>{trimOf(lean)}</output>
        <span>Water in the hold</span>
        <output data-ship-flood>{tonnes(flood)}</output>
        {weathered !== undefined && (
          <>
            <span>Storm</span>
            <output data-ship-storm>
              {Math.floor(Math.min(weathered, stormLasts))} of {stormLasts} s
            </output>
            <span>Mean trim, limit {mostTrim}°</span>
            <output data-ship-trim>{Math.abs(trim).toFixed(1)}°</output>
          </>
        )}
        {best > 0 && (
          <>
            <span>Most load held</span>
            <output data-ship-record>{tonnes(best)}</output>
          </>
        )}
        {state === 'sunk' ? (
          <strong data-ship-state>Sunk. Unload to start again.</strong>
        ) : failed ? (
          <strong data-ship-state>Trim over {mostTrim}°. Load her again.</strong>
        ) : (
          state === 'awash' && <strong data-ship-state>One end of the hold is under water.</strong>
        )}
        {shown === 'pressure' && (
          <div class='ship-scale'>
            <strong>Water pressure</strong>
            <span>0</span>
            <i />
            <span>70 kPa</span>
          </div>
        )}
      </div>
    </>
  );
}
