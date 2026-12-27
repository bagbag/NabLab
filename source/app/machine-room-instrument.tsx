import type { SkinView } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { machineKinds, machineRoom, type MachineKind } from '../model/two-machines';
import { inCut, inRoomFrame, machineRoomView, type MachineRoomReading } from '../model/two-machines-scene';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';

import './machine-room-instrument.css';

export const shownMachineRoom = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'machine-room' && object.appearance === 'machine-room'
    ? object
    : undefined;

const names: Readonly<Record<MachineKind, string>> = { unit: 'Air conditioner', floor: 'Floor heat pump' },
  { person } = machineRoom,
  { mast, floor, wall, glass } = machineRoomView.sensors,
  /** The probe at a height on the mast; and where each machine's panel hangs. */
  probe = (up: number) => inCut([mast[0], up, mast[2]]),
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

/** The two machines to press, what each gives and takes, and what the sensors read. */
export function MachineRoomInstrument({
  controller,
  grid,
  reading,
  shown,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: MachineRoomReading;
  shown: SkinView | undefined;
  view: ViewTransform;
}) {
  const { runs, heating, wanted, minutes, hurries, moves, electric, cop, water, dew } = reading,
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
    /** The two that differ; with the air's temperature shown also the globe and the surfaces. */
    felt: readonly (readonly [
      name: string,
      title: string,
      celsius: number,
      place: readonly [number, number],
    ])[] = [
      ['Head', 'Head, 1.7 m', reading.head, probe(person.head)],
      ['Feet', 'Feet, 0.1 m', reading.feet, probe(person.ankles)],
      ...(shown === 'heat'
        ? ([
            ['Feels', 'Felt, globe', reading.feels, probe(person.seated)],
            ['Floor', 'Floor', reading.floor, inCut(floor)],
            ['Wall', 'Outer wall', reading.wall, inCut(wall)],
            ['Glass', 'Glass', reading.glass, inCut(glass)],
          ] as const)
        : []),
    ],
    /** kW that end up where the machine sends its heat, and those of them that it carried. */
    whole = heating ? moves : moves + electric,
    carried = Math.max(0, whole - electric),
    other = machineKinds.find((kind) => kind !== runs)!,
    ratio = (kind: MachineKind) => cop[kind]?.toFixed(1) ?? '–';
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
            <span>
              {heating ? 'heat' : 'cooling'} {kilowatts(heating ? whole : moves)} kW
            </span>
          </p>
          <div class='room-energy' style={{ '--carried': carried / Math.max(0.01, whole) }}>
            <i>{kilowatts(carried)}</i>
            <i>{kilowatts(electric)}</i>
          </div>
          <p class='room-key'>
            <span>{heating ? 'from outside' : 'from inside'}</span>
            <span>electricity</span>
          </p>
          <p class='room-cop' data-room-cop={cop[runs]?.toFixed(2)}>
            <span>COP</span>
            <strong>{ratio(runs)}</strong>
          </p>
          {cop[other] !== undefined && (
            <p class='room-key'>
              <span>{names[other]}, before</span>
              <span>{ratio(other)}</span>
            </p>
          )}
        </div>
      )}
      {felt.map(([name, title, celsius, place]) => (
        <p key={name} class='room-felt' data-room-felt={name} style={at(...place)}>
          <span>{title}</span>
          <output style={{ color: tint(celsius, wanted) }}>{celsius.toFixed(1)} °C</output>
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
