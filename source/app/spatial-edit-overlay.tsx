import type { ViewPoint, ViewTransform } from '../model/view-transform';
import type { SpatialEditPlan } from './spatial-edit-plan';

import './spatial-edit-overlay.css';

export type SpatialEditOverlayProps = Readonly<{
  plan?: SpatialEditPlan;
  view: ViewTransform;
  /** A slingshot being pulled, in CSS pixels: the pull and each launched object's dotted path. */
  aim?: Readonly<{ from: ViewPoint; to: ViewPoint; paths: readonly (readonly ViewPoint[])[] }>;
}>;

/** Passive SVG rendering only; the parent owns edit-mode visibility and pointer input. */
export function SpatialEditOverlay({ plan, view, aim }: SpatialEditOverlayProps) {
  const { cssWidth, cssHeight } = view.raster;
  return (
    <svg
      xmlns='http://www.w3.org/2000/svg'
      class='spatial-edit-overlay'
      aria-hidden='true'
      width={cssWidth}
      height={cssHeight}
      viewBox={`0 0 ${cssWidth} ${cssHeight}`}
      preserveAspectRatio='none'
      style={{
        width: '100%',
        height: '100%',
      }}
    >
      {plan?.boundsCss && (
        <polygon
          class='spatial-edit-overlay__bounds'
          data-spatial-bounds=''
          points={plan.boundsCss.map(({ x, y }) => `${x},${y}`).join(' ')}
        />
      )}
      {plan?.members.map((member) => (
        <circle
          key={member.id}
          class='spatial-edit-overlay__member'
          data-member-id={member.id}
          cx={member.css.x}
          cy={member.css.y}
          r={14}
        />
      ))}
      {aim && (
        <g data-aim=''>
          <line
            class='spatial-edit-overlay__pull'
            x1={aim.from.x}
            y1={aim.from.y}
            x2={aim.to.x}
            y2={aim.to.y}
          />
          {aim.paths.map((path, index) => (
            <polyline
              key={index}
              class='spatial-edit-overlay__aim'
              data-aim-path=''
              points={path.map(({ x, y }) => `${x},${y}`).join(' ')}
            />
          ))}
        </g>
      )}
      {plan?.handles.map((handle) => (
        <g
          key={handle.kind}
          data-handle={handle.kind}
          data-targets={plan.targets.map(({ id }) => id).join(' ')}
        >
          {handle.line && (
            <line
              class={`spatial-edit-overlay__line spatial-edit-overlay__line--${handle.kind}`}
              data-handle-line={handle.kind}
              data-line-length-css={handle.line.lengthCss}
              x1={handle.line.from.x}
              y1={handle.line.from.y}
              x2={handle.line.to.x}
              y2={handle.line.to.y}
            />
          )}
          <circle
            class={`spatial-edit-overlay__handle spatial-edit-overlay__handle--${handle.kind}`}
            data-handle-grip={handle.kind}
            cx={handle.css.x}
            cy={handle.css.y}
            r={handle.kind === 'move' ? 8 : 6}
          />
        </g>
      ))}
    </svg>
  );
}
