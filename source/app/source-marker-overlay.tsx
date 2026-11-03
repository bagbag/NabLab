import { useLayoutEffect, useRef } from 'preact/hooks';

import { createViewTransform, measuredViewRaster } from '../model/view-transform';

export type SourceMarker = Readonly<{
  id: string;
  x: number;
  y: number;
  color: string;
  selected: boolean;
  label: string;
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
    // Legacy markers inherit the field's plot clip; only its camera-independent inset is needed here.
    const { origin, span } = createViewTransform(
      { x: 0.5, y: 0.5, zoom: 1 },
      { cssWidth, cssHeight, width: canvas.width, height: canvas.height },
    );
    context.save();
    context.beginPath();
    context.rect(origin * cssWidth, origin * cssHeight, span * cssWidth, span * cssHeight);
    context.clip();
    context.font = '11px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    for (const marker of markers) {
      if (!Number.isFinite(marker.x) || !Number.isFinite(marker.y)) {
        continue;
      }
      context.beginPath();
      context.arc(marker.x, marker.y, 11, 0, Math.PI * 2);
      context.fillStyle = marker.color;
      context.fill();
      context.strokeStyle = marker.selected ? '#fff' : marker.color;
      context.lineWidth = marker.selected ? 2.5 : 1;
      context.stroke();
      const rgb = parseInt(marker.color.slice(1), 16);
      context.fillStyle =
        (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 > 145 ? '#101725' : '#fff';
      context.fillText(marker.label, marker.x, marker.y + 4);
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
