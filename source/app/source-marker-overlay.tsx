import { useLayoutEffect, useRef } from 'preact/hooks';

import { measuredViewRaster, type ViewPoint } from '../model/view-transform';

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
}>;
export type SourceMarkerOverlayProps = Readonly<{
  markers: readonly SourceMarker[];
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  width?: number;
  height?: number;
}>;

export function SourceMarkerOverlay({
  markers,
  cssWidth,
  cssHeight,
  dpr,
  width,
  height,
}: SourceMarkerOverlayProps) {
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
    context.save();
    context.font = '11px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    for (const marker of markers) {
      if (!Number.isFinite(marker.x) || !Number.isFinite(marker.y)) {
        continue;
      }
      context.globalAlpha = marker.faint ? 0.4 : 1;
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
  }, [markers, cssWidth, cssHeight, dpr, raster.width, raster.height]);

  return (
    <canvas
      ref={canvasRef}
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
  );
}
