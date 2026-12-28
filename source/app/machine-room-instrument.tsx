import { useState } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { machineKinds, machineRoom, type MachineKind } from '../model/two-machines';
import { inCut, inRoomFrame, machineRoomView, type MachineRoomReading } from '../model/two-machines-scene';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { MachineRoomParts, PressureDiagram } from './machine-room-parts';
import type { MainController } from './main-controller';

import './machine-room-instrument.css';

export const shownMachineRoom = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'machine-room' && object.appearance === 'machine-room'
    ? object
    : undefined;

const names: Readonly<Record<MachineKind, string>> = { unit: 'Air conditioner', floor: 'Floor heat pump' },
  /** What starts a machine; the air conditioner by either of its units. */
  presses: readonly Readonly<{ kind: MachineKind; name: string; box: readonly number[] }>[] = [
    ...machineKinds.map((kind) => ({ kind, name: names[kind], box: machineRoomView.presses[kind] })),
    { kind: 'unit', name: 'Air conditioner, outdoor unit', box: machineRoomView.presses.roof },
  ],
  { person } = machineRoom,
  { chair, floor, wall, glass } = machineRoomView.readings,
  /** A height over the armchair; and where each machine's panel hangs. */
  probe = (up: number) => inCut([chair[0], up, chair[2]]),
  panels: Readonly<Record<MachineKind, readonly [number, number]>> = {
    unit: [3.08, 3.6],
    floor: [6.78, 1.16],
  },
  /** Metres that an arrow is wide for each kW, all of them. */
  perKilowatt = 0.075,
  /**
   * The ways of the energy while a machine heats, from tail to tip, and where the number stands: from the air outdoors,
   * from the socket, into the room. While it cools the first and the last go the other way.
   */
  ways: Readonly<Record<MachineKind, Readonly<Record<'outdoors' | 'electric' | 'room', EnergyWay>>>> = {
    floor: {
      outdoors: {
        way: [
          [8, 0.52],
          [7.53, 0.52],
        ],
        label: [7.55, 0.8],
      },
      electric: {
        way: [
          [6.605, 1.72],
          [6.605, 1.14],
        ],
        label: [6.52, 1.62],
        left: true,
      },
      room: {
        way: [
          [6.18, 0.3],
          [5.42, 0.3],
          [5.42, 0.03],
        ],
        label: [5.55, 0.68],
        left: true,
      },
    },
    unit: {
      outdoors: {
        way: [
          [2.3, 3.92],
          [1.73, 3.92],
        ],
        label: [2.36, 3.92],
      },
      electric: {
        way: [
          [0.835, 4.86],
          [0.835, 4.38],
        ],
        label: [0.93, 4.7],
      },
      room: {
        way: [
          [0.36, 2.26],
          [0.7, 1.67],
        ],
        label: [0.8, 1.86],
        // The air is drawn in, not where the cold air leaves.
        cools: {
          way: [
            [1.2, 2.62],
            [0.56, 2.62],
          ],
          label: [1.24, 2.62],
        },
      },
    },
  },
  kilowatts = (value: number) => value.toFixed(1),
  clock = (minutes: number) =>
    `${Math.floor(minutes / 60)}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`;
/** White as wanted, blue when colder, amber when warmer. */
const tint = (celsius: number, wanted: number) => {
  const by = Math.max(-1, Math.min(1, (celsius - wanted) / 3));
  return `color-mix(in srgb, ${by < 0 ? '#6bb6ff' : '#ffa14a'} ${(100 * Math.abs(by)).toFixed(0)}%, #fff)`;
};

type EnergyWay = Readonly<{
  way: readonly (readonly [number, number])[];
  label: readonly [number, number];
  /** Whether the number stands to the left of its place. */
  left?: boolean;
  /** Where it goes instead while the machine cools, if that is not the same way back. */
  cools?: Readonly<{ way: readonly (readonly [number, number])[]; label: readonly [number, number] }>;
}>;
/** An arrow's outline in metres: as wide as its kW from the tail to the head, whose tip is the end of the way. */
function outline(way: EnergyWay['way'], wide: number) {
  const half = wide / 2,
    head = Math.min(0.22, 0.05 + 0.8 * wide),
    ends = way.slice(),
    [tip, neck] = [way.at(-1)!, way.at(-2)!],
    far = Math.hypot(tip[0] - neck[0], tip[1] - neck[1]),
    [ux, uy] = [(tip[0] - neck[0]) / far, (tip[1] - neck[1]) / far],
    base = [tip[0] - head * ux, tip[1] - head * uy] as const;
  ends[ends.length - 1] = base;
  /** One side of the shaft, with its corners. */
  const side = (sign: number) =>
      ends.map(([x, y], k) => {
        const before = ends[Math.max(0, k - 1)],
          after = ends[Math.min(ends.length - 1, k + 1)],
          normal = ([ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]) => {
            const long = Math.hypot(bx - ax, by - ay) || 1;
            return [-(by - ay) / long, (bx - ax) / long] as const;
          },
          [a, b] = [
            k ? normal(before, [x, y]) : undefined,
            k < ends.length - 1 ? normal([x, y], after) : undefined,
          ],
          [nx, ny] = [(a ?? b!)[0] + (b ?? a!)[0], (a ?? b!)[1] + (b ?? a!)[1]],
          by = 2 / (nx * nx + ny * ny);
        return [x + sign * half * nx * by, y + sign * half * ny * by] as const;
      }),
    wing = half + 0.055;
  return [
    ...side(1),
    [base[0] - wing * uy, base[1] + wing * ux],
    tip,
    [base[0] + wing * uy, base[1] - wing * ux],
    ...side(-1).reverse(),
  ] as const;
}

/** The two machines to press, what each gives and takes, and what the air reads. */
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
  const [plots, plot] = useState(false),
    { runs, heating, wanted, minutes, hurries, moves, moist, electric, outdoors, cop, water, blown, dew } =
      reading,
    spotOf = (x: number, y: number) => {
      const spot = inRoomFrame(x, y),
        css = viewWorldToCss(view, {
          x: grid.frame.x + spot.x * grid.frame.size,
          y: grid.frame.y + spot.y * grid.frame.size,
        });
      return css;
    },
    at = (x: number, y: number) => {
      const { x: left, y: top } = spotOf(x, y);
      return { left: `${left}px`, top: `${top}px` };
    },
    metre =
      view.pixelsPerWorld * grid.frame.size * inRoomFrame(1, 0).x -
      view.pixelsPerWorld * grid.frame.size * inRoomFrame(0, 0).x,
    /** The two that differ; with the air's temperature shown also what one feels and the surfaces. */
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
            ['Feels', 'Felt, half air, half surfaces', reading.feels, probe(person.seated)],
            ['Floor', 'Floor', reading.floor, inCut(floor)],
            ['Wall', 'Outer wall', reading.wall, inCut(wall)],
            ['Glass', 'Glass', reading.glass, inCut(glass)],
          ] as const)
        : []),
    ],
    /** From where to where an arrow gets clearer. */
    ends = (way: EnergyWay['way']) => {
      const [tail, tip] = [spotOf(...way[0]), spotOf(...way.at(-1)!)];
      return { x1: tail.x, y1: tail.y, x2: tip.x, y2: tip.y };
    },
    damp = runs === 'unit' ? moist : 0,
    /** The way of an arrow: while the machine cools, heat comes out of the room and goes outdoors. */
    wayOf = (kind: MachineKind, name: keyof (typeof ways)[MachineKind]) => {
      const { way, cools, ...rest } = ways[kind][name];
      return heating || name === 'electric' ? { ...rest, way } : { ...rest, way: way.toReversed(), ...cools };
    },
    /** What does not add up in the arrows: heat that the machine's own metal takes, or gives back. */
    kept = `${kilowatts(Math.abs(reading.metal))} kW`,
    metal =
      Math.abs(reading.metal) > Math.max(0.2, 0.12 * (moves + damp))
        ? reading.metal > 0
          ? heating
            ? `Warming up: ${kept} still go into its own metal`
            : `Cooling down: ${kept} still come out of its own metal`
          : `${kept} of it ${heating ? 'come out of its warm' : 'go into its cold'} metal`
        : cop[runs ?? 'unit'] === undefined
          ? 'Starting: its COP follows in a moment'
          : undefined,
    /** kW of each arrow, and what they are. */
    energy = [
      ['outdoors', outdoors, heating ? 'from outdoors' : 'to outdoors'],
      ['electric', electric, 'electricity'],
      [
        'room',
        moves + damp,
        `${heating ? 'into' : 'out of'} the ${runs === 'floor' ? 'floor’s water' : 'room'}${
          damp > 0.05 ? `, ${kilowatts(damp)} of it as moisture` : ''
        }`,
      ],
    ] as const,
    other = machineKinds.find((kind) => kind !== runs)!,
    ratio = (kind: MachineKind) => cop[kind]?.toFixed(1) ?? '–';
  return (
    <div class='room-machines' style={{ '--metre': `${metre}px` }}>
      <MachineRoomParts reading={reading} at={spotOf} metre={metre} />
      {presses
        .filter(({ kind }) => kind !== runs)
        .map(({ kind, name, box: [left, lower, right, upper] }) => (
          <button
            key={name}
            type='button'
            class='room-press'
            aria-label={name}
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
            <span>Start: {names[kind]}</span>
          </button>
        ))}
      {runs && (
        <svg class='room-energy' aria-hidden>
          {energy.map(([name, power]) => {
            const { way } = wayOf(runs, name);
            return (
              power > 0.02 && (
                <g key={name} data-room-energy={name} data-cools={!heating || undefined}>
                  <linearGradient id={`room-${name}`} gradientUnits='userSpaceOnUse' {...ends(way)}>
                    <stop offset='0' />
                    <stop offset='0.7' />
                  </linearGradient>
                  <polygon
                    fill={`url(#room-${name})`}
                    points={outline(way, perKilowatt * power)
                      .map(([x, y]) => {
                        const spot = spotOf(x, y);
                        return `${spot.x.toFixed(1)},${spot.y.toFixed(1)}`;
                      })
                      .join(' ')}
                  />
                </g>
              )
            );
          })}
        </svg>
      )}
      {runs &&
        energy.map(([name, power, what]) => {
          const { label, left } = wayOf(runs, name);
          return (
            <p
              key={name}
              class='room-power'
              data-room-power={name}
              data-left={left || undefined}
              style={at(...label)}
            >
              <strong>{kilowatts(power)} kW</strong>
              <span>{what}</span>
            </p>
          );
        })}
      {runs && (
        <div class='room-panel' data-room-panel={runs} style={at(...panels[runs])}>
          <p class='room-cop' data-room-cop={cop[runs]?.toFixed(2)}>
            <span>COP</span>
            <strong>{ratio(runs)}</strong>
          </p>
          <p class='room-key'>
            <span>{runs === 'floor' ? 'Supply water' : 'Supply air'}</span>
            <span>{(runs === 'floor' ? water : (blown ?? 0)).toFixed(0)} °C</span>
          </p>
          {cop[other] !== undefined && (
            <p class='room-key'>
              <span>{names[other]}</span>
              <span>COP {ratio(other)}</span>
            </p>
          )}
          {metal && <p class='room-metal'>{metal}</p>}
          <p
            class='room-does'
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
          >
            <button
              type='button'
              aria-pressed={plots}
              title='Pressure of the propane on its way round, over the heat in it'
              onClick={() => plot(!plots)}
            >
              Diagram
            </button>
            <button type='button' onClick={() => controller.triggerGrid(grid.id, runs)}>
              Switch off
            </button>
          </p>
        </div>
      )}
      {runs && plots && (
        <div class='room-plot' style={{ ...at(4.58, 4.7), width: `${2.76 * metre}px` }}>
          <PressureDiagram reading={reading} kind={runs} />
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
