import { useLayoutEffect, useRef } from 'preact/hooks';

import type { DecorProp } from '../model/scene-presentation';
import { measuredViewRaster, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { SceneCalloutSprite } from './scene-callout-plan';
import { paintDecorProps, paintSceneCallouts } from './scene-decor-paint';

export type SourceMarker = Readonly<{
  id: string;
  x: number;
  y: number;
  color: string;
  selected: boolean;
  label: string;
  /** Source type mark drawn before the number; charges and walls have none. */
  glyph?: string;
  /** Edit-only hint when the Look hides markers: a small translucent dot and wall line, no number. */
  faint?: boolean;
  /** A wall's two ends in CSS pixels, drawn as a dashed segment. */
  wall?: readonly [ViewPoint, ViewPoint];
  metalPlate?: Readonly<{ halfWidth: number; halfHeight: number; rotation: number }>;
  glassTube?: Readonly<{ halfWidth: number; halfHeight: number; rotation: number }>;
}>;
export type ScenePresentationOverlayProps = Readonly<{
  markers: readonly SourceMarker[];
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  width?: number;
  height?: number;
  decor?: Readonly<{
    props: readonly DecorProp[];
    callouts: readonly SceneCalloutSprite[];
    view: ViewTransform;
    skins: boolean;
    handles: boolean;
    selected?: string;
  }>;
}>;

function paintMetalPlate(context: CanvasRenderingContext2D, marker: SourceMarker): void {
  const plate = marker.metalPlate;
  if (!plate) {
    return;
  }
  const { halfWidth, halfHeight, rotation } = plate;
  context.save();
  context.translate(marker.x, marker.y);
  context.rotate(rotation);
  const horizontal = halfWidth > halfHeight;
  const sweep = context.createLinearGradient(
    horizontal ? 0 : -halfWidth,
    horizontal ? -halfHeight : 0,
    horizontal ? 0 : halfWidth,
    horizontal ? halfHeight : 0,
  );
  sweep.addColorStop(0, '#535a65');
  sweep.addColorStop(0.22, '#a4abb2');
  sweep.addColorStop(0.48, '#e1e4e8');
  sweep.addColorStop(0.67, '#8e959e');
  sweep.addColorStop(1, '#464c55');
  context.beginPath();
  context.roundRect(
    -halfWidth,
    -halfHeight,
    halfWidth * 2,
    halfHeight * 2,
    Math.min(2, halfWidth / 2, halfHeight / 2),
  );
  context.fillStyle = sweep;
  context.fill();
  context.strokeStyle = marker.selected ? '#fff' : '#232734';
  context.lineWidth = marker.selected ? 2 : 1;
  context.stroke();
  context.restore();
}

export function paintScenePresentation(
  context: CanvasRenderingContext2D,
  markers: readonly SourceMarker[],
  decor?: ScenePresentationOverlayProps['decor'],
): void {
  context.save();
  context.font = '11px system-ui';
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  for (const marker of markers) {
    if (!Number.isFinite(marker.x) || !Number.isFinite(marker.y)) {
      continue;
    }
    context.globalAlpha = marker.faint ? 0.4 : 1;
    if (marker.glassTube) {
      const { halfWidth, halfHeight, rotation } = marker.glassTube;
      const cap = Math.min(12, halfHeight * 0.3);
      const radius = Math.min(cap, halfWidth);
      context.save();
      context.translate(marker.x, marker.y);
      context.rotate(rotation);
      context.fillStyle = '#bad4ef17';
      context.strokeStyle = marker.selected ? '#fff' : '#d5ebf4ca';
      context.lineWidth = marker.selected ? 2 : 1.5;
      context.beginPath();
      context.roundRect(-halfWidth, -halfHeight, 2 * halfWidth, 2 * halfHeight, radius);
      context.fill();
      context.stroke();
      context.fillStyle = '#7d8fa6';
      for (const x of [-halfWidth, halfWidth - cap]) {
        context.beginPath();
        context.roundRect(x, -halfHeight, cap, 2 * halfHeight, cap / 3);
        context.fill();
        context.stroke();
      }
      context.restore();
      if (!marker.selected) {
        continue;
      }
    }
    if (marker.metalPlate) {
      paintMetalPlate(context, marker);
      continue;
    }
    if (marker.wall) {
      context.beginPath();
      context.setLineDash([4, 4]);
      context.moveTo(marker.wall[0].x, marker.wall[0].y);
      context.lineTo(marker.wall[1].x, marker.wall[1].y);
      context.strokeStyle = marker.color;
      context.lineWidth = 2;
      context.stroke();
      context.setLineDash([]);
    }
    context.beginPath();
    context.arc(marker.x, marker.y, marker.faint ? 5 : 11, 0, Math.PI * 2);
    context.fillStyle = marker.color;
    context.fill();
    context.strokeStyle = marker.selected ? '#fff' : marker.color;
    context.lineWidth = marker.selected ? 2.5 : 1;
    context.stroke();
    if (marker.faint) {
      continue;
    }
    const rgb = parseInt(marker.color.slice(1), 16);
    context.fillStyle =
      (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 > 145 ? '#101725' : '#fff';
    context.fillText((marker.glyph ?? '') + marker.label, marker.x, marker.y + 4);
  }
  context.restore();
  if (decor) {
    paintDecorProps(context, decor.props, decor.view, decor.skins, decor.handles, decor.selected);
    paintSceneCallouts(context, decor.callouts, decor.view);
  }
}

export function ScenePresentationOverlay({
  markers,
  cssWidth,
  cssHeight,
  dpr,
  width,
  height,
  decor,
}: ScenePresentationOverlayProps) {
  const raster = measuredViewRaster(
    cssWidth,
    cssHeight,
    dpr,
    width === undefined || height === undefined ? undefined : { width, height },
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (cssWidth <= 0 || cssHeight <= 0) {
      return;
    }
    context.setTransform(canvas.width / cssWidth, 0, 0, canvas.height / cssHeight, 0, 0);
    paintScenePresentation(context, markers, decor);
  }, [markers, decor, cssWidth, cssHeight, dpr, raster.width, raster.height]);

  return (
    <>
      <canvas
        ref={canvasRef}
        class='explorer-scene-presentation-overlay'
        data-props={decor?.props.length || undefined}
        aria-hidden='true'
        width={cssWidth > 0 ? raster.width : 0}
        height={cssHeight > 0 ? raster.height : 0}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          background: 'transparent',
        }}
      />
      {decor && decor.callouts.length > 0 && (
        <ul class='explorer-scene-callouts' aria-label='Scene callouts'>
          {decor.callouts.map(({ id, text }) => (
            <li key={id}>{text}</li>
          ))}
        </ul>
      )}
    </>
  );
}
