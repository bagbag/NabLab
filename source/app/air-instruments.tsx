import type { CompositionFrame } from '../composition';
import { districtListener, districtMetres, districtSteps, gaugeHigh } from '../model/district-scene';
import type { GridFieldObject } from '../model/field-document';
import { tubeLayout, tubeSolution } from '../model/gas-tube-scene';
import { strikeDistance } from '../model/strike';
import { surfacePole } from '../model/view-tilt';
import { clearEdges, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { FieldSubmittedView } from '../runtime/field-session';
import { BoomInstrument } from './boom-instrument';
import { PushInstrument } from './push-instrument';
import { RadarInstrument, RadarRings, RadarSizes } from './radar-instrument';
import { SceneReading } from './scene-reading';
import { ThunderInstrument } from './thunder-instrument';

import './air-instruments.css';

type Readings = Pick<
  FieldSubmittedView,
  | 'flame'
  | 'hearing'
  | 'struck'
  | 'push'
  | 'losses'
  | 'peaks'
  | 'boom'
  | 'stems'
  | 'thunder'
  | 'radar'
  | 'tube'
  | 'flight'
  | 'sides'
>;

const degrees = 180 / Math.PI;

/** What the bolts have struck, how far from the microphone the last came down, and behind a click how long its thunder took. */
function StrikeReading({ hearing: { now, sounds }, struck }: Required<Pick<Readings, 'hearing' | 'struck'>>) {
  const last = sounds.at(-1);
  if (last?.of.kind !== 'thunder') {
    return null;
  }
  const { strike, listener, soundSpeed } = last.of.places,
    metres = strikeDistance(strike, listener),
    way = metres / soundSpeed,
    since = Math.max(0, now - last.at);
  return (
    <SceneReading
      rows={[
        { label: 'Church : mast', value: `${struck.church} : ${struck.mast}` },
        { label: 'Distance of the bolt', value: `${metres.toFixed(0)} m` },
      ]}
      more={[
        {
          label: since < way ? 'Since the flash' : 'Thunder after',
          value: `${Math.min(way, since).toFixed(1)} s`,
        },
        { label: 'Hit ground or tree', value: `${struck.ground + struck.tree}` },
      ]}
      note='Hits since anything was moved'
    />
  );
}

/** Names the tallest front in sight that a shock and its echo from the ground have joined into, on the side it runs to. */
function StemLabel({ stems, view }: { stems: NonNullable<Readings['stems']>; view: ViewTransform }) {
  const { left, right, top, bottom } = clearEdges(view.raster),
    room = 90,
    shown = stems
      .map((stem) => ({ ...viewWorldToCss(view, stem), way: stem.way }))
      .find(
        ({ x, y, way }) =>
          Math.min(x, x + way * room) > left && Math.max(x, x + way * room) < right && y > top && y < bottom,
      );
  return (
    shown && (
      <text
        class='air-name'
        x={shown.x + 10 * shown.way}
        y={shown.y + 5}
        text-anchor={shown.way > 0 ? 'start' : 'end'}
        data-mach-stem
      >
        Mach stem
      </text>
    )
  );
}

function Dial({ value, max, x, y, r, foot }: Record<'value' | 'max' | 'x' | 'y' | 'r' | 'foot', number>) {
  // From lower left over the top to lower right.
  const turn = (share: number) => (-120 + 240 * Math.max(0, Math.min(1, share))) / degrees,
    at = (share: number, out: number) => ({
      x: x + out * r * Math.sin(turn(share)),
      y: y - out * r * Math.cos(turn(share)),
    }),
    tip = at(value / max, 0.7);
  return (
    <g>
      <line x1={x} x2={x} y1={y + r} y2={foot} stroke='#7f8b96' stroke-width={0.22 * r} />
      <line
        x1={x - 0.05 * r}
        x2={x - 0.05 * r}
        y1={y + r}
        y2={foot}
        stroke='#c5ced6'
        stroke-width={0.05 * r}
      />
      <circle cx={x} cy={y} r={1.1 * r} fill='#6d5430' />
      <circle cx={x} cy={y} r={1.05 * r} fill='#c49a52' />
      <circle cx={x} cy={y} r={0.95 * r} fill='#f4f1ea' />
      {Array.from({ length: 11 }, (_, k) => {
        const from = at(k / 10, 0.86),
          to = at(k / 10, k % 5 ? 0.76 : 0.68);
        return (
          <line
            key={k}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke='#26313c'
            stroke-width={k % 5 ? 1 : 2}
          />
        );
      })}
      <line x1={x} y1={y} x2={tip.x} y2={tip.y} stroke='#c03936' stroke-width='2.5' stroke-linecap='round' />
      <circle cx={x} cy={y} r={0.1 * r} fill='#26313c' />
      <text class='air-dial' x={x} y={y + 0.66 * r} text-anchor='middle' data-gauge>
        {value < 9.95 ? value.toFixed(1) : value.toFixed(0)}
      </text>
    </g>
  );
}

/** The gauges on a shock tube, the names of its waves and the key of its screen. */
function TubeInstruments({
  tube: { pressures, since },
  grid,
  frame,
  view,
}: {
  tube: NonNullable<Readings['tube']>;
  grid: GridFieldObject;
  frame: CompositionFrame;
  view: ViewTransform;
}) {
  const { gauges, gaugeUp, half, screen } = tubeLayout,
    { params, inputs } = grid.grid,
    css = (x: number, y: number) =>
      viewWorldToCss(view, { x: frame.x + frame.size * (x - 0.5), y: frame.y + frame.size * (y - 0.5) }),
    burst = since - params.hold,
    exact = tubeSolution(grid),
    max = Math.max(params.pressure, inputs.pressure?.mapping.value ?? 0) / params.pressure,
    top = css(0.5, 0.5 - half),
    under = css(0.5, 0.5 + 1.3 * half).y + 20,
    r = Math.min(34, 0.043 * frame.size * view.pixelsPerWorld),
    corner = css(screen.x + screen.halfWidth, screen.y - screen.halfHeight),
    { speeds } = exact ?? {},
    waves =
      speeds && exact && burst > 0 && burst < exact.ends
        ? [
            { name: 'Expansion fan', note: 'thinner and colder', speed: (speeds.head + speeds.tail) / 2 },
            { name: 'Contact', note: 'left gas meets right gas', speed: speeds.contact },
            { name: 'Shock', note: 'squeezed and hot', speed: speeds.shock },
          ].map((wave) => ({ ...wave, x: css(0.5 + wave.speed * burst, 0.5).x }))
        : [];
  return (
    <>
      {gauges.map((at, k) => {
        const { x, y } = css(at, 0.5 - gaugeUp);
        return (
          <Dial
            key={at}
            value={(pressures[k] ?? 0) / params.pressure}
            max={max}
            x={x}
            y={y}
            r={r}
            foot={top.y}
          />
        );
      })}
      {burst < 0 && (
        <text class='air-name' x={top.x} y={under} text-anchor='middle'>
          Diaphragm
        </text>
      )}
      {waves.map(({ name, note, x }, k) => {
        const room = Math.min(...waves.flatMap((other, at) => (at === k ? [] : [Math.abs(other.x - x)])));
        return (
          room > 84 && (
            <g key={name}>
              <text class='air-name' x={x} y={under} text-anchor='middle' data-wave>
                {name}
              </text>
              {room > 124 && (
                <text x={x} y={under + 17} text-anchor='middle'>
                  {note}
                </text>
              )}
            </g>
          )
        );
      })}
      {[
        { name: 'Pressure', color: '#ffb84d' },
        { name: 'Density', color: '#5fb8ff' },
        { name: 'Exact solution', color: '#fff', dash: '4 4' },
      ].map(({ name, color, dash }, row) => (
        <g key={name} transform={`translate(${corner.x - 146} ${corner.y + 24 + 20 * row})`}>
          <line x2='24' y1='-4' y2='-4' stroke={color} stroke-width='3' stroke-dasharray={dash} />
          <text x='32'>{name}</text>
        </g>
      ))}
    </>
  );
}

/** The Mach angle on both sides of a body faster than sound, whose sine is one over its speed. */
function FlightInstruments({
  flight: { mach, nose },
  view,
}: {
  flight: NonNullable<Readings['flight']>;
  view: ViewTransform;
}) {
  const from = viewWorldToCss(view, nose),
    angle = mach > 1 ? Math.asin(1 / mach) : undefined,
    long = 0.98 * view.pixelsPerWorld,
    arc = 0.36 * view.pixelsPerWorld,
    along = (reach: number, side: number) => ({
      x: from.x + reach * Math.cos(angle!),
      y: from.y + side * reach * Math.sin(angle!),
    });
  if (angle === undefined) {
    return (
      <text class='air-name' x={from.x - 16} y={from.y + 5} text-anchor='end' data-mach={mach.toFixed(2)}>
        Mach {mach.toFixed(2)}
      </text>
    );
  }
  const start = along(arc, 1),
    end = along(arc * 0.86, 1);
  return (
    <g>
      {[-1, 1].map((side) => {
        const to = along(long, side);
        return (
          <line
            key={side}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke='#ffb27a'
            stroke-width='2'
            stroke-dasharray='9 7'
          />
        );
      })}
      <path
        d={`M ${from.x + arc} ${from.y} A ${arc} ${arc} 0 0 1 ${start.x} ${start.y}`}
        fill='none'
        stroke='#ffb27a'
        stroke-width='2'
      />
      <text class='air-name' x={from.x - 16} y={from.y + 5} text-anchor='end' data-mach={mach.toFixed(2)}>
        Mach {mach.toFixed(2)}
      </text>
      <text class='air-name' x={end.x - 14} y={end.y + 44} text-anchor='end' data-mach-angle>
        Mach angle {(angle * degrees).toFixed(0)}°
      </text>
    </g>
  );
}

/** The pressures left and right of the gate, on the box. */
function SideInstruments({
  sides: { left, right, most },
  grid,
  frame,
  view,
}: {
  sides: NonNullable<Readings['sides']>;
  grid: GridFieldObject;
  frame: CompositionFrame;
  view: ViewTransform;
}) {
  const { width, height } = grid.grid.extent,
    unit = frame.size * view.pixelsPerWorld,
    r = Math.min(42, 0.055 * unit);
  return (
    <>
      {[left, right].map((value, side) => {
        const { x, y } = viewWorldToCss(view, {
          x: frame.x + (side - 0.5) * (width / 2) * frame.size,
          y: frame.y - (height / 2) * frame.size,
        });
        return (
          <g key={side}>
            <Dial value={value} max={most || 1} x={x} y={y - 0.09 * unit} r={r} foot={y} />
            <text class='air-name' x={x + 1.3 * r} y={y - 0.09 * unit + 5} data-side>
              {side ? 'Pressure right' : 'Pressure left'}
            </text>
          </g>
        );
      })}
    </>
  );
}

/** A town's gauges: the highest pressure at each so far and how far it is from the latest charge. */
function PeakInstruments({
  peaks: { gauges, from },
  view,
}: {
  peaks: NonNullable<Readings['peaks']>;
  view: ViewTransform;
}) {
  return (
    <>
      {gauges.map(({ id, name, x: worldX, y: worldY, peak }) => {
        const { foot, shown, head } = surfacePole(view, { x: worldX, y: worldY }, gaugeHigh),
          { x, y } = head,
          way = Math.hypot(worldX - from.x, worldY - from.y) * districtMetres,
          step = districtSteps.findLast((one) => (peak ?? 0) >= one.from),
          reading =
            peak === undefined ? 'in a house' : peak >= 0.005 ? `+${(100 * peak).toFixed(0)} %` : '\u2013';
        return (
          <g key={id} data-peak-gauge={id}>
            {view.tilt && (
              <g class='air-gauge-pole'>
                <line x1={foot.x} y1={foot.y} x2={shown.x} y2={shown.y} opacity='0.3' />
                <line x1={shown.x} y1={shown.y} x2={x} y2={y} />
                <ellipse
                  cx={foot.x}
                  cy={foot.y}
                  rx='7'
                  ry={7 * view.tilt.pitch.cos}
                  opacity={shown.y < foot.y - 1 ? 0.35 : 1}
                />
              </g>
            )}
            <circle cx={x} cy={y} r='9' fill='#0b0f17d9' stroke='#fff8ea' stroke-width='2' />
            <circle cx={x} cy={y} r='4.5' fill={step?.colour ?? '#8fa0b3'} />
            <rect
              x={x + 15}
              y={y - 20}
              width={Math.max(118, 14 + 7.8 * name.length)}
              height='40'
              rx='7'
              fill='#0b1620e0'
            />
            <text class='air-gauge-name' x={x + 23} y={y - 5}>
              {name}
            </text>
            {id === districtListener && (
              // An ear: here one listens.
              <path
                class='air-gauge-ear'
                transform={`translate(${x + 30 + 7.8 * name.length} ${y - 17})`}
                d='M1 5.5a4.5 4.5 0 0 1 9 0c0 3.4-3.2 3.6-3.4 6.2-.2 2.2-3.4 2.4-3.8.2M3.6 5.6a2 2 0 0 1 3.9 0c0 1.4-1.6 1.6-1.6 3'
              />
            )}
            <text class='air-gauge-value' x={x + 23} y={y + 13}>
              <tspan fill={step?.colour ?? '#fff8ea'} data-peak>
                {reading}
              </tspan>
              <tspan dx='7' class='air-gauge-way'>
                {way.toFixed(0)} m
              </tspan>
            </text>
          </g>
        );
      })}
    </>
  );
}

/** What is written over the picture of a gas, from the readings of the frame it shows. */
export function AirInstruments({
  readings: { flame, hearing, struck, push, losses, peaks, boom, stems, thunder, radar, tube, flight, sides },
  grid,
  frame,
  view,
}: {
  readings: Readings;
  grid: GridFieldObject;
  frame: CompositionFrame;
  view: ViewTransform;
}) {
  return (
    <>
      <svg class='air-instruments'>
        {peaks && <PeakInstruments peaks={peaks} view={view} />}
        {stems && <StemLabel stems={stems} view={view} />}
        {tube && <TubeInstruments tube={tube} grid={grid} frame={frame} view={view} />}
        {sides && <SideInstruments sides={sides} grid={grid} frame={frame} view={view} />}
        {radar && <RadarRings grid={grid.grid} frame={frame} view={view} />}
        {radar && <RadarSizes radar={radar} grid={grid.grid} frame={frame} view={view} />}
        {flight && <FlightInstruments flight={flight} view={view} />}
      </svg>
      {hearing && struck && <StrikeReading hearing={hearing} struck={struck} />}
      {flame !== undefined && (
        <SceneReading
          rows={[{ label: 'Hottest flame', value: `${10 * Math.round(flame / 10)} °C` }]}
          note='30 cm over the ground'
        />
      )}
      {push && <PushInstrument trace={push} losses={losses} />}
      {thunder && <ThunderInstrument {...thunder} />}
      {radar && <RadarInstrument reading={radar.heard} grid={grid.grid} frame={frame} view={view} />}
      {boom && <BoomInstrument reading={boom} />}
    </>
  );
}
