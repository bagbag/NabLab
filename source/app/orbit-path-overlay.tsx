import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { PlannedOrbitPath } from './orbit-path-plan';

export type OrbitPathOverlayProps = Readonly<{
  paths: readonly PlannedOrbitPath[];
  view: ViewTransform;
}>;

export function OrbitPathOverlay({ paths, view }: OrbitPathOverlayProps) {
  const { cssWidth, cssHeight } = view.raster;
  const scaleX = view.span * view.camera.zoom * cssWidth,
    scaleY = view.span * view.camera.zoom * cssHeight;
  return (
    <svg
      xmlns='http://www.w3.org/2000/svg'
      aria-hidden='true'
      width={cssWidth}
      height={cssHeight}
      viewBox={`0 0 ${cssWidth} ${cssHeight}`}
      preserveAspectRatio='none'
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        background: 'transparent',
        overflow: 'hidden',
        clipPath: `inset(${view.origin * 100}%)`,
      }}
    >
      {paths.map(({ id, orbit, color }) => {
        const center = viewWorldToCss(view, { x: orbit.cx, y: orbit.cy });
        const cosine = Math.cos(orbit.angle),
          sine = Math.sin(orbit.angle);
        // Rotate in world space before the possibly non-square CSS projection.
        const matrix = [scaleX * cosine, scaleY * sine, -scaleX * sine, scaleY * cosine, center.x, center.y];
        return (
          <ellipse
            key={id}
            data-orbit-id={id}
            cx={0}
            cy={0}
            rx={orbit.rx}
            ry={orbit.ry}
            transform={`matrix(${matrix.join(' ')})`}
            fill='none'
            stroke={color}
            stroke-width={1}
            vector-effect='non-scaling-stroke'
          />
        );
      })}
    </svg>
  );
}
