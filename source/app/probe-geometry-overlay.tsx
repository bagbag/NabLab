import type { ProbeWorkspace } from '../model/field-workspace';
import type { ProbePoint } from '../model/scalar-probes';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';

export function ProbeGeometryOverlay({
  probes,
  lineStart,
  view,
}: {
  probes: ProbeWorkspace;
  lineStart: ProbePoint | null;
  view: ViewTransform;
}) {
  const point = probes.point
    ? viewWorldToCss(view, { x: probes.point.position[0], y: probes.point.position[1] })
    : null;
  const start = probes.line
    ? viewWorldToCss(view, { x: probes.line.start[0], y: probes.line.start[1] })
    : null;
  const end = probes.line ? viewWorldToCss(view, { x: probes.line.end[0], y: probes.line.end[1] }) : null;
  const pending = lineStart ? viewWorldToCss(view, { x: lineStart[0], y: lineStart[1] }) : null;
  const { cssWidth, cssHeight } = view.raster;
  return (
    <svg
      class='explorer-probe-overlay'
      aria-hidden='true'
      width={cssWidth}
      height={cssHeight}
      viewBox={`0 0 ${cssWidth} ${cssHeight}`}
      preserveAspectRatio='none'
      data-line-start={lineStart ? 'true' : 'false'}
      style={{ width: '100%', height: '100%' }}
    >
      {start && end && <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} class='explorer-probe-line' />}
      {start && <circle cx={start.x} cy={start.y} r='5' class='explorer-probe-line-point' />}
      {end && <circle cx={end.x} cy={end.y} r='5' class='explorer-probe-line-point' />}
      {point && <circle cx={point.x} cy={point.y} r='5' class='explorer-probe-point' />}
      {pending && <circle cx={pending.x} cy={pending.y} r='6' class='explorer-probe-pending' />}
    </svg>
  );
}
