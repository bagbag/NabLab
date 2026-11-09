import { useLayoutEffect, useRef } from 'preact/hooks';

import type { AmplitudeUnit, ScalarUnit } from '../model/field-output';
import { measuredViewRaster } from '../model/view-transform';
import { formatSampleValue } from '../visuals';

export type SampleValueLabel = Readonly<{ x: number; y: number; value: number }>;
export type SampleValueOverlayProps = Readonly<{
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  width?: number;
  height?: number;
  labels: readonly SampleValueLabel[];
  unit?: ScalarUnit | AmplitudeUnit;
}>;

export function SampleValueOverlay({
  cssWidth,
  cssHeight,
  dpr,
  width,
  height,
  labels,
  unit,
}: SampleValueOverlayProps) {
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
    // Rounded backing dimensions still map each supplied position to its exact CSS coordinate.
    context.setTransform(canvas.width / cssWidth, 0, 0, canvas.height / cssHeight, 0, 0);
    context.font = '12px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#e2e9f5';
    for (const label of labels) {
      if (Number.isFinite(label.value) && Number.isFinite(label.x) && Number.isFinite(label.y)) {
        context.fillText(formatSampleValue(label.value, unit), label.x, label.y);
      }
    }
  }, [cssWidth, cssHeight, dpr, raster.width, raster.height, labels, unit]);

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
