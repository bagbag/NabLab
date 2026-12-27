import type { CompositionFrame } from '../composition';
import { beamHeight, rainBeam, rainMap, rainReach } from '../model/rain';
import { closeWindow } from '../model/rain-close';
import { beamEcho, layerEcho, ringAt, sideFlakes, sideHigh } from '../model/rain-side';
import type { ViewTransform } from '../model/view-transform';

/** The beam from the side, how it climbs through rain, melting snow and snow, over the lower part of the land. */
export function RainSide({
  frame,
  view,
  params,
}: {
  frame: CompositionFrame;
  view: ViewTransform;
  params: Readonly<Record<string, number>>;
}) {
  const near = closeWindow(view, frame),
    { left } = near,
    room = rainMap(view, frame).left - left,
    width = Math.min(820, Math.max(340, 0.8 * room), room - 8),
    height = Math.round(Math.min(330, 0.36 * width + 78)),
    top = near.top + near.height - height,
    [x0, x1, y0, y1] = [44, width - 16, height - 34, 40],
    x = (km: number) => x0 + ((x1 - x0) * km) / rainReach,
    y = (km: number) => y0 - ((y0 - y1) * km) / sideHigh,
    { tilt } = params,
    layers = layerEcho(params),
    ring = ringAt(layers, tilt!),
    far = Array.from({ length: 31 }, (_, k) => 2 * k),
    edge = (aside: number) => far.map((km) => `${x(km)} ${y(beamHeight(km, tilt!, aside) / 1e3)}`),
    beam = `M${[...edge(1), ...edge(-1).toReversed()].join('L')}Z`,
    freezing = y(rainBeam.freezing / 1e3),
    // The words stand on the side of the mark that has room.
    before = !!ring && ring > 0.55 * rainReach,
    words: readonly (readonly [number, number, number])[] = [
      [x1 - 90, freezing, 90],
      [x1 - 80, freezing + 22, 80],
      [before ? x0 : x1 - 45, y0 - 4, 45],
      ...(ring ? [[before ? x(ring) - 105 : x(ring), y0 - 4, 105] as const] : []),
    ],
    // No flake where words are.
    flakes = sideFlakes.filter(({ x: km, high }) =>
      words.every(
        ([from, low, long]) =>
          x(km) < from - 4 || x(km) > from + long + 4 || y(high) > low + 4 || y(high) < low - 24,
      ),
    );
  // Too narrow to read, it would only hide the land.
  if (width < 240) {
    return null;
  }
  return (
    <svg
      class='rain-screen rain-side'
      style={{ left: `${left}px`, top: `${top}px` }}
      width={width}
      height={height}
      role='img'
      aria-label='The beam from the side'
    >
      <defs>
        <clipPath id='rain-side-clip'>
          <rect x={x0} y={y1} width={x1 - x0} height={y0 - y1} />
        </clipPath>
        <linearGradient id='rain-side-echo' gradientUnits='userSpaceOnUse' x1={x0} x2={x1}>
          {far.map((km) => (
            <stop
              key={km}
              offset={km / rainReach}
              stop-color='#ffa04a'
              stop-opacity={Math.max(0, Math.min(0.9, beamEcho(layers, km, tilt!) / 10))}
            />
          ))}
        </linearGradient>
        <linearGradient id='rain-side-layer' x2='0' y2='1'>
          {layers.map((echo, k) => (
            <stop
              key={k}
              offset={k / layers.length}
              stop-color='#ffa04a'
              stop-opacity={Math.max(0, 0.02 * echo)}
            />
          ))}
        </linearGradient>
      </defs>
      <rect class='panel' x={0.5} y={0.5} width={width - 1} height={height - 1} rx={14} />
      <text class='title' x={14} y={26}>
        The beam from the side
      </text>
      {width >= 340 && (
        <text x={width - 16} y={26} text-anchor='end'>
          heights stretched
        </text>
      )}
      <g clip-path='url(#rain-side-clip)'>
        <rect class='air' x={x0} y={y1} width={x1 - x0} height={y0 - y1} />
        <rect
          x={x0}
          y={freezing}
          width={x1 - x0}
          height={y(0) - y(layers.length * 0.04)}
          fill='url(#rain-side-layer)'
        />
        <path class='beam' d={beam} />
        <path d={beam} fill='url(#rain-side-echo)' />
        {flakes.map(({ x: km, high, width: wide, wet }, k) => {
          const r = Math.max(1.3, (width / 850) * wide);
          return (
            <g key={k} transform={`translate(${x(km)} ${y(high)})`}>
              {wet < 1 && (
                <path
                  class='flake'
                  opacity={1 - 0.6 * wet}
                  d={`M0 ${-r}V${r}M${-0.87 * r} ${-0.5 * r}L${0.87 * r} ${0.5 * r}M${-0.87 * r} ${0.5 * r}L${0.87 * r} ${-0.5 * r}`}
                />
              )}
              {wet > 0 && (
                <ellipse
                  class='water'
                  opacity={0.35 + 0.65 * wet}
                  rx={wet < 1 ? 0.8 * r : r}
                  ry={wet < 1 ? 0.8 * r : 1.7 * r}
                />
              )}
            </g>
          );
        })}
        <path class='freezing' d={`M${x0} ${freezing}H${x1}`} />
      </g>
      <path class='axis' d={`M${x0} ${y1}V${y0}H${x1}`} />
      {[1, 2, 3].map((km) => (
        <text key={km} x={x0 - 8} y={y(km) + 5} text-anchor='end'>
          {km}
        </text>
      ))}
      {[0, 20, 40, 60].map((km) => (
        <text key={km} x={x(km)} y={y0 + 20} text-anchor={km === 60 ? 'end' : 'middle'}>
          {km === 60 ? '60 km' : km}
        </text>
      ))}
      <text class='ring' x={x1 - 6} y={freezing - 7} text-anchor='end'>
        Snow, 0 °C
      </text>
      <text class='ring here' x={x1 - 6} y={freezing + 16} text-anchor='end'>
        Wet flakes
      </text>
      <text class='ring' x={before ? x0 + 8 : x1 - 6} y={y0 - 9} text-anchor={before ? 'start' : 'end'}>
        Rain
      </text>
      {ring && (
        <>
          <path class='mark' d={`M${x(ring)} ${y(beamHeight(ring, tilt!) / 1e3)}V${y0}`} />
          <text
            class='ring here'
            x={x(ring) + (before ? -7 : 7)}
            y={y0 - 9}
            text-anchor={before ? 'end' : 'start'}
          >
            Ring at {Math.round(ring)} km
          </text>
        </>
      )}
    </svg>
  );
}
