import { useEffect, useState } from 'preact/hooks';

import { diagramDome, diagramPlace } from '../model/heat-pump-scene';
import { cutaways, monoblock } from '../model/machine-cutaway';
import { machineRoom, type MachineKind } from '../model/two-machines';
import type { LoopReading, MachineRoomReading } from '../model/two-machines-scene';

type Box = readonly [left: number, low: number, right: number, high: number];
type Row = readonly [name: string, value: string];
type Part = Readonly<{
  id: string;
  name: string;
  box: Box;
  /** Where its label hangs, and which of its corners is there. */
  label: readonly [x: number, y: number];
  corner: 'below' | 'above' | 'left-above';
  rows: readonly Row[];
}>;

const { width, height, losses } = machineRoom,
  round = ([x, y, wide, high]: readonly number[]): Box => [x - wide, y - high, x + wide, y + high],
  degrees = (celsius: number) => `${celsius.toFixed(0)} °C`.replace('-', '−'),
  bar = (pressure: number) => `${pressure.toFixed(1)} bar`,
  power = (kilowatts: number) => `${kilowatts.toFixed(1)} kW`,
  change = (from: number, to: number) => `${degrees(from).slice(0, -3)} → ${degrees(to)}`;

/** The parts of the machine that runs: a standing one has nothing to tell. */
function machineParts(
  kind: MachineKind,
  now: LoopReading,
  { outdoors, electric }: MachineRoomReading,
): readonly Part[] {
  const own = cutaways[kind],
    { heating, suction, discharge, beforeValve } = now,
    [low, high] = now.pressure,
    [cold, warm] = now.boils,
    flow: Row = ['Propane', `${now.flow.toFixed(1)} g/s`],
    boils: readonly Row[] = [
      ['Boils at', `${degrees(cold)}, ${bar(low)}`],
      ['Leaves as gas', degrees(suction.celsius)],
    ],
    condenses: readonly Row[] = [
      ['Turns liquid at', `${degrees(warm)}, ${bar(high)}`],
      ['Comes as gas', degrees(discharge.celsius)],
      ['Leaves as liquid', degrees(beforeValve.celsius)],
    ],
    // In the garden all labels hang on the house's wall, on the roof all below the unit.
    hangs = (x: number): Pick<Part, 'label' | 'corner'> =>
      kind === 'floor'
        ? { label: [5.95, 0.86], corner: 'left-above' }
        : { label: [Math.max(0.9, x), 3.5], corner: 'below' },
    [left, lower, right, upper] = own.coil,
    part = (id: string, name: string, box: Box, rows: readonly Row[]): Part => ({
      id,
      name,
      box,
      rows,
      ...hangs((box[0] + box[2]) / 2),
    });
  return [
    part(
      'outdoor',
      'Outdoor coil',
      [left, lower, right, upper],
      [
        ...(heating ? boils : condenses),
        [heating ? 'Heat from the air' : 'Heat to the air', power(outdoors)],
      ],
    ),
    part('compressor', 'Compressor', round(own.compressor), [
      ['Pressure', `${low.toFixed(1)} → ${bar(high)}`],
      ['Gas', change(suction.celsius, discharge.celsius)],
      flow,
      ['Electricity', `${power(electric)}, ${now.turns.toFixed(0)} turns/s`],
    ]),
    part('turner', 'Four-way valve', round(own.turner), [
      ['Hot gas to', heating ? (kind === 'floor' ? 'the plates' : 'the wall unit') : 'the outdoor coil'],
      ['', `${degrees(discharge.celsius)}, ${bar(high)}`],
      ['Cold gas from', heating ? 'the outdoor coil' : kind === 'floor' ? 'the plates' : 'the wall unit'],
      ['', `${degrees(suction.celsius)}, ${bar(low)}`],
    ]),
    part('valve', 'Expansion valve', round(own.valve), [
      ['Pressure', `${high.toFixed(1)} → ${bar(low)}`],
      ['Liquid', change(beforeValve.celsius, cold)],
      ['Turns to gas', `${(100 * now.flash).toFixed(0)}%`],
      ['Open', `${(100 * now.opening).toFixed(0)}%`],
    ]),
    kind === 'floor'
      ? part('indoor', 'Plate exchanger', round(monoblock.plates), [
          ...(heating ? condenses : boils),
          ['Water', change(...now.leaves)],
        ])
      : {
          id: 'indoor',
          name: 'Wall coil',
          box: [0.01, 2.35, 0.29, 2.76],
          ...(heating
            ? { label: [0.62, 3], corner: 'below' as const }
            : { label: [0.62, 2.2], corner: 'below' as const }),
          rows: [
            ...(heating ? condenses : boils),
            ['Air', change(...now.leaves)],
            ...(heating ? [] : [['Water out of the air', `${now.drips.toFixed(0)} g/min`] as const]),
          ],
        },
  ];
}
/** Floor and outer walls, which always have something to tell. */
function houseParts({
  runs,
  water,
  back,
  screed,
  floor,
  wall,
  outside,
  toFloor,
}: MachineRoomReading): readonly Part[] {
  const walls: readonly Row[] = [
    ['Inner face', degrees(wall)],
    ['Outdoors', degrees(outside)],
    [wall > outside ? 'Loses' : 'Lets in', `${(losses.wall * Math.abs(wall - outside)).toFixed(0)} W/m²`],
  ];
  return [
    {
      id: 'floor',
      name: 'Floor',
      box: [0, -0.27, width, 0],
      label: [0.9, 0.1],
      corner: 'above',
      rows: [
        ...(runs === 'floor'
          ? ([
              ['Water in, back', change(water, back)],
              [toFloor < 0 ? 'Takes from it' : 'Gives it', power(Math.abs(toFloor))],
            ] as const)
          : []),
        ['Screed', degrees(screed)],
        ['Surface', degrees(floor)],
      ],
    },
    {
      id: 'wall',
      name: 'Outer wall',
      box: [-0.32, 0, 0, height],
      label: [0.08, 0.45],
      corner: 'above',
      rows: walls,
    },
  ];
}

/**
 * The parts to press for their values, and the label of the one that was. Only a machine that runs has parts: one that
 * stands is one large button that starts it, so no press can do both.
 */
export function MachineRoomParts({
  reading,
  at,
  metre,
}: {
  reading: MachineRoomReading;
  at: (x: number, y: number) => Readonly<{ x: number; y: number }>;
  metre: number;
}) {
  const [asked, ask] = useState<string>(),
    { runs, loops } = reading,
    loop = runs && loops[runs],
    parts = [...houseParts(reading), ...(runs && loop ? machineParts(runs, loop, reading) : [])],
    // The parts of another machine have the same names.
    keyOf = ({ id }: Part) => (id === 'floor' || id === 'wall' ? id : `${runs}-${id}`),
    open = parts.find((part) => keyOf(part) === asked);
  useEffect(() => {
    if (!asked) {
      return;
    }
    const close = ({ target }: Event) => {
      if (!(target instanceof Element && target.closest('.room-part'))) {
        ask(undefined);
      }
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [asked]);
  const spot = open && at(...open.label),
    end = open && at((open.box[0] + open.box[2]) / 2, (open.box[1] + open.box[3]) / 2);
  return (
    <>
      {parts.map((part) => {
        const [left, low, right, high] = part.box,
          { x, y } = at((left + right) / 2, (low + high) / 2);
        return (
          <button
            key={keyOf(part)}
            type='button'
            class='room-part'
            aria-label={part.name}
            aria-expanded={part === open}
            style={{
              left: `${x}px`,
              top: `${y}px`,
              width: `${(right - left) * metre}px`,
              height: `${(high - low) * metre}px`,
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            onClick={() => ask(part === open ? undefined : keyOf(part))}
          />
        );
      })}
      {open && spot && end && (
        <>
          {open.id !== 'floor' && open.id !== 'wall' && (
            <svg class='room-leader' aria-hidden>
              <line x1={spot.x} y1={spot.y} x2={end.x} y2={end.y} />
              <circle cx={end.x} cy={end.y} r='3' />
            </svg>
          )}
          <div
            class='room-values'
            data-room-values={open.id}
            data-corner={open.corner}
            role='status'
            style={{ left: `${spot.x}px`, top: `${spot.y}px` }}
          >
            <strong>{open.name}</strong>
            <dl>
              {open.rows.map(([name, value], k) => (
                <div key={k}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </>
      )}
    </>
  );
}

const sheet = { wide: 560, high: 235, left: 40, right: 10, top: 14, bottom: 28 },
  dot = (enthalpy: number, pressure: number) => {
    const { x, y } = diagramPlace(enthalpy, pressure);
    return onSheet(x, y);
  };
function onSheet(x: number, y: number) {
  return {
    x: sheet.left + x * (sheet.wide - sheet.left - sheet.right),
    y: sheet.high - sheet.bottom - y * (sheet.high - sheet.top - sheet.bottom),
  };
}
const list = (points: readonly Readonly<{ x: number; y: number }>[]) =>
    points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
  dome = list(diagramDome.map(({ x, y }) => onSheet(x, y))),
  /** Before the compressor, behind it, before the valve, behind it. */
  corners = ({ suction, discharge, beforeValve, pressure: [low, high] }: LoopReading) => [
    dot(suction.enthalpy, low),
    dot(discharge.enthalpy, high),
    dot(beforeValve.enthalpy, high),
    dot(beforeValve.enthalpy, low),
  ];

/** The way of the propane round a machine by its pressure and the heat in it, and faintly that of the other as it ran last. */
export function PressureDiagram({
  reading: { loops },
  kind,
}: {
  reading: MachineRoomReading;
  kind: MachineKind;
}) {
  const now = loops[kind],
    other = loops[kind === 'floor' ? 'unit' : 'floor'];
  if (!now) {
    return null;
  }
  const [suction, discharge, liquid, wet] = corners(now),
    indoor = kind === 'floor' ? 'plate exchanger' : 'wall coil',
    [above, below] = now.heating ? [indoor, 'outdoor coil'] : ['outdoor coil', indoor];
  return (
    <svg
      class='room-diagram'
      viewBox={`0 0 ${sheet.wide} ${sheet.high}`}
      role='img'
      aria-label='Pressure-enthalpy diagram of propane'
    >
      {[2, 5, 10, 20].map((pressure) => {
        const { x, y } = dot(90, pressure);
        return (
          <g key={pressure} class='room-grid'>
            <line x1={x} y1={y} x2={sheet.wide - sheet.right} y2={y} />
            <text x={x - 6} y={y + 5} text-anchor='end'>
              {pressure}
            </text>
          </g>
        );
      })}
      {[200, 400, 600].map((enthalpy) => (
        <text
          key={enthalpy}
          class='room-scale'
          x={dot(enthalpy, 1).x}
          y={sheet.high - 7}
          text-anchor='middle'
        >
          {enthalpy}
        </text>
      ))}
      <text class='room-scale' x={sheet.wide - sheet.right} y={sheet.high - 7} text-anchor='end'>
        kJ/kg
      </text>
      <text class='room-scale' x={6} y={16}>
        bar
      </text>
      <polygon class='room-dome' points={dome} />
      {other && <polygon class='room-cycle' data-before points={list(corners(other))} />}
      <polygon class='room-cycle' points={list([suction, discharge, liquid, wet])} />
      <text x={(liquid.x + discharge.x) / 2} y={liquid.y - 8} text-anchor='middle'>
        {above}
      </text>
      <text x={(wet.x + suction.x) / 2} y={wet.y + 19} text-anchor='middle'>
        {below}
      </text>
      <text x={(suction.x + discharge.x) / 2 + 14} y={(suction.y + discharge.y) / 2 + 5}>
        compressor
      </text>
      <text x={liquid.x + 9} y={(liquid.y + wet.y) / 2 + 6}>
        expansion valve
      </text>
      {other && (
        <text class='room-scale' x={sheet.wide - sheet.right} y={18} text-anchor='end'>
          dashed: {kind === 'floor' ? 'air conditioner' : 'floor heat pump'}, before
        </text>
      )}
    </svg>
  );
}
