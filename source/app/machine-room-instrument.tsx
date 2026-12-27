import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { machineKinds, machineRoom, type MachineKind } from '../model/two-machines';
import { inRoomFrame, machineRoomView, type MachineRoomReading } from '../model/two-machines-scene';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';

import './machine-room-instrument.css';

export const shownMachineRoom = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'machine-room' && object.appearance === 'machine-room'
    ? object
    : undefined;

const names: Readonly<Record<MachineKind, string>> = { unit: 'Air conditioner', floor: 'Floor heat pump' },
  { person } = machineRoom,
  /** Metres right of the person and up, where the readings stand; and where each machine's panel hangs. */
  beside = person.at + 0.32,
  panels: Readonly<Record<MachineKind, readonly [number, number]>> = {
    unit: [1.9, 4.42],
    floor: [5.9, 1.62],
  },
  kilowatts = (value: number) => value.toFixed(1),
  clock = (minutes: number) =>
    `${Math.floor(minutes / 60)}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`;
/** White as wanted, blue when colder, amber when warmer. */
const tint = (celsius: number, wanted: number) => {
  const by = Math.max(-1, Math.min(1, (celsius - wanted) / 3));
  return `color-mix(in srgb, ${by < 0 ? '#6bb6ff' : '#ffa14a'} ${(100 * Math.abs(by)).toFixed(0)}%, #fff)`;
};

/** The two machines to press, what each moves, and what the person feels. */
export function MachineRoomInstrument({
  controller,
  grid,
  reading,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: MachineRoomReading;
  view: ViewTransform;
}) {
  const { runs, heating, wanted, minutes, hurries, moves, electric, water, dew } = reading,
    at = (x: number, y: number) => {
      const spot = inRoomFrame(x, y),
        css = viewWorldToCss(view, {
          x: grid.frame.x + spot.x * grid.frame.size,
          y: grid.frame.y + spot.y * grid.frame.size,
        });
      return { left: `${css.x}px`, top: `${css.y}px` };
    },
    metre =
      view.pixelsPerWorld * grid.frame.size * inRoomFrame(1, 0).x -
      view.pixelsPerWorld * grid.frame.size * inRoomFrame(0, 0).x,
    felt = [
      ['Head', reading.head, person.head],
      ['Feels', reading.feels, person.seated],
      ['Feet', reading.feet, person.ankles + 0.12],
    ] as const,
    all = felt.map(([, celsius]) => celsius),
    // Whole degrees would hide what is left between them.
    digits = Math.max(...all) - Math.min(...all) < 1 ? 1 : 0,
    /** kW that end up where the machine sends its heat, and those of them that it carried. */
    whole = heating ? moves : moves + electric,
    carried = Math.max(0, whole - electric);
  return (
    <div class='room-machines' style={{ '--metre': `${metre}px` }}>
      {machineKinds.map((kind) => {
        const [left, lower, right, upper] = machineRoomView.presses[kind],
          on = runs === kind;
        return (
          <button
            key={kind}
            type='button'
            class='room-press'
            aria-label={names[kind]}
            aria-pressed={on}
            data-waits={!runs || undefined}
            style={{
              ...at(left, upper),
              width: `${(right - left) * metre}px`,
              height: `${(upper - lower) * metre}px`,
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            onClick={() => controller.triggerGrid(grid.id, kind)}
          >
            {!on && <span>{names[kind]}</span>}
          </button>
        );
      })}
      {runs && (
        <div class='room-panel' data-room-panel={runs} style={at(...panels[runs])}>
          <p>
            <strong>{names[runs]}</strong>
            <span>{kilowatts(heating ? whole : moves)} kW</span>
          </p>
          <div class='room-energy' style={{ '--carried': carried / Math.max(0.01, whole) }}>
            <i>{kilowatts(carried)}</i>
            <i>{kilowatts(electric)}</i>
          </div>
          <p class='room-key'>
            <span>{heating ? 'from outside' : 'from inside'}</span>
            <span>electricity</span>
          </p>
        </div>
      )}
      {/* At rest the two that differ; the third once there is something to compare. */}
      {felt
        .filter(([name]) => runs || name !== 'Feels')
        .map(([name, celsius, up]) => (
          <p key={name} class='room-felt' data-room-felt={name} style={at(beside, up)}>
            <span>{name}</span>
            <output style={{ color: tint(celsius, wanted) }}>{celsius.toFixed(digits)}°</output>
          </p>
        ))}
      {runs === 'floor' && !heating && (
        <p class='room-water' data-room-water style={at(0.1, 0)}>
          Water {water.toFixed(0)}°, dew below {dew.toFixed(0)}°
        </p>
      )}
      {(runs || hurries) && (
        <p class='room-clock' data-hurries={hurries || undefined} style={at(machineRoom.width - 0.1, 0)}>
          <span>After</span>
          <output>{clock(minutes)} h</output>
        </p>
      )}
    </div>
  );
}
