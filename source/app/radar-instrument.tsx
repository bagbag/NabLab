import { useEffect, useRef } from 'preact/hooks';

import type { CompositionFrame } from '../composition';
import type { GridFieldObject } from '../model/field-document';
import {
  antennaUp,
  approach,
  beamWidth,
  echoWidth,
  farthestAim,
  pulseFits,
  quietest,
  radarReach,
  seemingWidth,
  shortestTone,
  tones,
} from '../model/radar';
import { radarSees } from '../model/radar-scene';
import { clearEdges, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { FieldSubmittedView } from '../runtime/field-session';
import type { RadarBeam, RadarReading } from '../runtime/radar-grid';

import './radar-instrument.css';

const floor = -60;
const tens = [10, 20, 30, 40, 50];

/** How far the rings in the picture are from the antenna, in waves, beside the way straight ahead. */
export function RadarRings({
  grid: { params, extent },
  frame,
  view,
}: {
  grid: GridFieldObject['grid'];
  frame: CompositionFrame;
  view: ViewTransform;
}) {
  const wave = params.wavelength * frame.size,
    turn = (50 * Math.PI) / 180;
  return (
    <>
      {tens
        .filter((far) => far * Math.sin(turn) * params.wavelength < extent.width / 2 - params.wavelength)
        .map((far) => {
          const { x, y } = viewWorldToCss(view, {
            x: frame.x + far * wave * Math.sin(turn),
            y: frame.y + (extent.height * frame.size) / 2 - (antennaUp + far * Math.cos(turn)) * wave,
          });
          return (
            <text key={far} class='radar-ring' x={x} y={y + 4} text-anchor='middle'>
              {far}
            </text>
          );
        })}
    </>
  );
}

/**
 * How wide a ball is that sends as much back as the radar heard from where a thing stands; undefined where no beam
 * looked since a scene second.
 */
function seen(
  { beams }: RadarReading,
  aim: number,
  distance: number,
  long: number,
  since: number,
): number | undefined {
  const near = beams.filter((beam) => beam.at >= since && Math.abs(beam.aim - aim) < 0.7 * beamWidth);
  if (!near.length) {
    return undefined;
  }
  let most = 0;
  for (const { pulse, trace } of near) {
    // An answer that ran through a cable comes a little late.
    const from = Math.max(trace.deafTo, distance - long / 2 - 2) / trace.step,
      to = (distance + long / 2 + 4) / trace.step;
    for (let k = Math.ceil(from); k < Math.min(to, trace.levels.length); k++) {
      if (trace.levels[k] > trace.floor) {
        most = Math.max(most, seemingWidth(echoWidth(trace.levels[k], k * trace.step, pulse)));
      }
    }
  }
  return most;
}
const rounded = (waves: number) => (waves < 9.95 ? waves.toFixed(1) : waves.toFixed(0));

/** Above each thing how wide it is, and how wide it looks to the radar: as wide as a ball with the same echo. */
export function RadarSizes({
  radar: { heard, things },
  grid,
  frame,
  view,
}: {
  radar: NonNullable<FieldSubmittedView['radar']>;
  grid: GridFieldObject['grid'];
  frame: CompositionFrame;
  view: ViewTransform;
}) {
  const wave = grid.params.wavelength * frame.size,
    stands = useRef(new Map<string, { pose: string; since: number }>()),
    /** The scene second since when a thing stands as it does now: what was heard before says nothing about it. */
    since = ({ id, pose }: (typeof things)[number], now: number) => {
      const last = stands.current.get(id),
        from = !last ? 0 : last.pose === pose ? Math.min(last.since, now) : now;
      stands.current.set(id, { pose, since: from });
      return from;
    };
  return (
    <>
      {things.map((thing) => {
        const long = thing.long / wave,
          { aim, distance } = radarSees(frame, grid, thing),
          seems = heard && seen(heard, aim, distance, long, since(thing, heard.now)),
          { x, y } = viewWorldToCss(view, { x: thing.x, y: thing.y - thing.long / 2 - wave });
        return (
          <text key={thing.id} class='radar-size' data-thing={thing.id} x={x} y={y - 20}>
            {rounded(long).replace('.0', '')} waves wide
            {seems !== undefined && (
              <tspan x={x} dy='1.25em'>
                {seems ? `looks ${rounded(seems)} wide to the radar` : 'the radar sees nothing'}
              </tspan>
            )}
          </text>
        );
      })}
    </>
  );
}

/** How bright an echo is on the screen, from its strength: nothing up to `faint`, all there is from `bright`. */
const [faint, bright] = [-50, -14];
const glow = [
  [0, 11, 22, 32],
  [0.35, 112, 52, 16],
  [0.75, 255, 154, 61],
  [1, 255, 238, 214],
] as const;
function colour(level: number): string {
  const share = Math.max(0, Math.min(1, (level - faint) / (bright - faint))),
    to = Math.max(
      1,
      glow.findIndex(([from]) => from >= share),
    ),
    [a, b] = [glow[to - 1], glow[to]],
    mix = (share - a[0]) / (b[0] - a[0]);
  return `rgb(${[1, 2, 3].map((k) => Math.round(a[k] + mix * (b[k] - a[k]))).join(' ')})`;
}

/**
 * The fan of everything the antenna heard, the same way up as the scene: each beam is a strip in its own direction, as
 * bright as what came back from each distance, and it fades until the beam comes again.
 */
function RadarFan({
  reading,
  radius,
  turn,
}: {
  reading: RadarReading | undefined;
  radius: number;
  /** Scene seconds from one beam to the next in the same direction. */
  turn: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    strips = useRef<{ dpr: number; radius: number; of: WeakMap<RadarBeam, CanvasGradient> }>(undefined),
    pad = 16,
    width = 2 * radius * Math.sin(farthestAim) + 2 * pad,
    height = radius + pad,
    x = (far: number, aim: number) => width / 2 + (radius * far * Math.sin(aim)) / radarReach,
    y = (far: number, aim: number) => height - 4 - (radius * far * Math.cos(aim)) / radarReach;
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) {
      return;
    }
    const dpr = devicePixelRatio;
    if (strips.current?.dpr !== dpr || strips.current.radius !== radius) {
      strips.current = { dpr, radius, of: new WeakMap() };
      context.canvas.width = Math.round(width * dpr);
      context.canvas.height = Math.round(height * dpr);
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.translate(width / 2, height - 4);
    const wedge = (from: number, to: number) => {
      context.beginPath();
      context.moveTo(0, 0);
      context.arc(0, 0, radius, from - Math.PI / 2, to - Math.PI / 2);
      context.closePath();
    };
    const half = beamWidth / 2;
    wedge(-farthestAim - half, farthestAim + half);
    context.fillStyle = 'rgb(11 22 32)';
    context.fill();
    for (const beam of reading?.beams ?? []) {
      let strip = strips.current.of.get(beam);
      if (!strip) {
        const { trace } = beam,
          from = Math.ceil(trace.deafTo / trace.step);
        strip = context.createRadialGradient(0, 0, 0, 0, 0, radius);
        strip.addColorStop(0, colour(faint));
        for (let k = from; k * trace.step <= radarReach && k < trace.levels.length; k++) {
          strip.addColorStop((k * trace.step) / radarReach, colour(trace.levels[k]));
        }
        strips.current.of.set(beam, strip);
      }
      context.globalAlpha = 1 - 0.7 * Math.min(1, Math.max(0, reading!.now - beam.at) / turn);
      context.fillStyle = strip;
      wedge(beam.aim - half, beam.aim + half);
      context.fill();
    }
    context.globalAlpha = 1;
    context.lineWidth = 1;
    context.strokeStyle = 'rgb(125 160 178 / 24%)';
    for (const far of tens) {
      context.beginPath();
      context.arc(
        0,
        0,
        (radius * far) / radarReach,
        -farthestAim - half - Math.PI / 2,
        farthestAim + half - Math.PI / 2,
      );
      context.stroke();
    }
    if (reading) {
      context.strokeStyle = 'rgb(150 205 255 / 75%)';
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(0, 0);
      context.lineTo(radius * Math.sin(reading.pulse.aim), -radius * Math.cos(reading.pulse.aim));
      context.stroke();
    }
  });
  return (
    <div class='radar-fan' style={`width: ${width}px; height: ${height}px`}>
      <canvas ref={canvas} role='img' aria-label='Echoes by direction and distance' />
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden='true'>
        {[20, 40].map((far) => (
          <text key={far} x={x(far, farthestAim + beamWidth) + 2} y={y(far, farthestAim + beamWidth) + 6}>
            {far}
          </text>
        ))}
      </svg>
    </div>
  );
}

/** How strong what comes back from one direction is over how far it has been. */
function RadarChart({
  reading,
  width,
  height,
}: {
  reading: RadarReading | undefined;
  width: number;
  height: number;
}) {
  const chart = { left: 46, right: width - 12, top: 10, bottom: height - 40 },
    x = (far: number) => chart.left + ((chart.right - chart.left) * far) / radarReach,
    y = (level: number) =>
      chart.top + ((chart.bottom - chart.top) * Math.min(0, Math.max(floor, level))) / floor,
    { trace, done } = reading ?? { trace: undefined, done: false },
    echo = trace?.echo,
    from = trace ? Math.ceil(trace.deafTo / trace.step) : 0,
    heard =
      trace && trace.levels.length > from
        ? Math.min(trace.levels.length - 1, Math.floor(radarReach / trace.step))
        : undefined;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role='img'
      aria-label='Echo over distance'
    >
      {[0, -20, -40, floor].map((level) => (
        <g key={level}>
          <line x1={chart.left} x2={chart.right} y1={y(level)} y2={y(level)} />
          <text x={chart.left - 8} y={y(level) + 4} text-anchor='end'>
            {level ? `−${-level}` : '0 dB'}
          </text>
        </g>
      ))}
      {tens.map((far) => (
        <g key={far}>
          <line x1={x(far)} x2={x(far)} y1={chart.top} y2={chart.bottom} />
          <text x={x(far)} y={chart.bottom + 18} text-anchor='middle'>
            {far}
          </text>
        </g>
      ))}
      <text x={(chart.left + chart.right) / 2} y={chart.bottom + 35} text-anchor='middle'>
        Distance in waves
      </text>
      {trace && (
        <g class='deaf'>
          <rect
            x={chart.left}
            y={chart.top}
            width={x(trace.deafTo) - chart.left}
            height={chart.bottom - chart.top}
          />
          <text
            transform={`translate(${(chart.left + x(trace.deafTo)) / 2 + 4} ${(chart.top + chart.bottom) / 2}) rotate(-90)`}
            text-anchor='middle'
          >
            sending
          </text>
        </g>
      )}
      {trace && heard !== undefined && (
        <>
          <path
            d={`M${x(trace.deafTo)} ${chart.bottom}${Array.from(trace.levels.subarray(from, heard + 1), (level, k) => `L${x((from + k) * trace.step).toFixed(1)} ${y(level).toFixed(1)}`).join('')}L${x(heard * trace.step)} ${chart.bottom}`}
          />
          {!done && (
            <line
              class='now'
              x1={x(heard * trace.step)}
              x2={x(heard * trace.step)}
              y1={chart.top}
              y2={chart.bottom}
            />
          )}
        </>
      )}
      {trace && trace.floor > quietest && (
        <line class='floor' x1={x(trace.deafTo)} x2={chart.right} y1={y(trace.floor)} y2={y(trace.floor)} />
      )}
      {echo && (
        <g class='echo'>
          <circle cx={x(echo.distance)} cy={y(echo.level)} r='5' />
          <text x={x(echo.distance) - 11} y={y(echo.level) + 5} text-anchor='end'>
            {echo.level.toFixed(0).replace('-', '−')} dB
          </text>
        </g>
      )}
    </svg>
  );
}

const speedOf = (shift: number, { speed, wavelength }: GridFieldObject['grid']['params']) =>
  (approach(shift) * speed) / wavelength;
/** Slower than this, in waves a second, a thing stands as far as the radar can tell. */
const standing = 0.15;
/** How high the echo sounds beside the pulse, and how fast that says the thing moves. */
function RadarToneChart({
  reading,
  params,
  width,
}: {
  reading: RadarReading | undefined;
  params: GridFieldObject['grid']['params'];
  width: number;
}) {
  const height = 112,
    chart = { left: 46, right: width - 12, top: 34, bottom: height - 20 },
    most = tones.at(-1)!,
    x = (shift: number) => (chart.left + chart.right) / 2 + ((chart.right - chart.left) * shift) / (2 * most),
    y = (fit: number) => chart.bottom - (chart.bottom - chart.top) * fit,
    hump = (fits: readonly number[]) =>
      `M${chart.left} ${chart.bottom}${fits.map((fit, k) => `L${x(tones[k]).toFixed(1)} ${y(fit).toFixed(1)}`).join('')}L${chart.right} ${chart.bottom}`,
    tone = reading && reading.of === 1 && !reading.sweeping ? reading.trace.echo?.tone : undefined,
    speed = tone && speedOf(tone.shift, params);
  return (
    <svg
      class='tone'
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role='img'
      aria-label='Tone of the echo'
    >
      <text x={chart.left} y='20'>
        {speed === undefined
          ? 'Tone of the echo'
          : Math.abs(speed) < standing
            ? 'As high as the pulse: it stands'
            : `${speed > 0 ? 'Higher: comes closer' : 'Lower: goes away'}, ${Math.abs(speed).toFixed(1)} waves/s`}
      </text>
      <path class='sent' d={hump(pulseFits(params.pulse))} />
      {tone && <path d={hump(tone.fits)} />}
      <text x={chart.left} y={height - 4}>
        lower
      </text>
      <text x={x(0)} y={height - 4} text-anchor='middle'>
        pulse
      </text>
      <text x={chart.right} y={height - 4} text-anchor='end'>
        higher
      </text>
    </svg>
  );
}

/** The radar's screen: what came back from every direction, and under it from the last one. Nothing else of the scene. */
export function RadarInstrument({
  reading,
  grid,
  frame,
  view,
}: {
  reading: RadarReading | undefined;
  grid: GridFieldObject['grid'];
  frame: CompositionFrame;
  view: ViewTransform;
}) {
  const clear = clearEdges(view.raster),
    edge = viewWorldToCss(view, { x: frame.x + (grid.extent.width * frame.size) / 2, y: frame.y }).x,
    width = Math.max(190, clear.right - edge - 24),
    inner = width - 28,
    radius = Math.min((inner - 32) / (2 * Math.sin(farthestAim)), 0.52 * (clear.bottom - clear.top)),
    // Under the fan, its words and the edges of the screen.
    tells = grid.params.pulse >= shortestTone,
    left = clear.bottom - clear.top - radius - 110 - (tells ? 118 : 0),
    height = Math.min(0.75 * width, left),
    heard = reading,
    echo = heard?.trace.echo,
    tone = heard?.of === 1 && !heard.sweeping ? echo?.tone : undefined,
    said = heard?.sweeping
      ? 'Sweeping'
      : echo
        ? `${echo.distance.toFixed(1)} waves away`
        : heard
          ? heard.done
            ? 'No echo'
            : 'Listening'
          : 'No pulse sent yet';
  return (
    <figure
      class='radar-screen'
      style={`width: ${width}px`}
      data-echo={echo?.distance.toFixed(2)}
      data-level={echo?.level.toFixed(1)}
      data-speed={tone && speedOf(tone.shift, grid.params).toFixed(2)}
      data-beams={heard?.beams.length ?? 0}
    >
      <figcaption>
        <span>
          {heard && heard.of > 1 ? `${heard.added} of ${heard.of} pulses added up` : 'What the antenna hears'}
        </span>
        <output>{said}</output>
      </figcaption>
      <RadarFan reading={heard} radius={radius} turn={grid.params.turn} />
      {height > 110 && <RadarChart reading={heard} width={inner} height={height} />}
      {tells && <RadarToneChart reading={heard} params={grid.params} width={inner} />}
    </figure>
  );
}
