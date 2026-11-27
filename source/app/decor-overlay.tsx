import { useLayoutEffect, useRef } from 'preact/hooks';

import type { DecorProp } from '../model/scene-presentation';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';

function project(prop: DecorProp, view: ViewTransform) {
  const { frame } = prop;
  const center = viewWorldToCss(view, frame);
  return { center, size: frame.size * view.pixelsPerWorld, rotation: frame.rotation };
}

export function hitDecorProp(
  props: readonly DecorProp[],
  view: ViewTransform,
  point: ViewPoint,
  skins: boolean,
): DecorProp | undefined {
  return props.findLast((prop) => {
    const { center, size, rotation } = project(prop, view);
    const x = point.x - center.x,
      y = point.y - center.y;
    if (Math.hypot(x, y) <= 7) {
      return true;
    }
    if (!skins || prop.kind === 'wires') {
      return false;
    }
    const cos = Math.cos(rotation),
      sin = Math.sin(rotation);
    return Math.abs(x * cos + y * sin) <= size && Math.abs(-x * sin + y * cos) <= size * 0.45;
  });
}

export function paintDecorProps(
  context: CanvasRenderingContext2D,
  props: readonly DecorProp[],
  view: ViewTransform,
  skins: boolean,
  handles = false,
  selected?: string,
): void {
  for (const prop of props) {
    const { center, size, rotation } = project(prop, view);
    if (![center.x, center.y, size].every(Number.isFinite)) {
      continue;
    }
    context.save();
    context.translate(center.x, center.y);
    if (skins) {
      context.rotate(rotation);
      context.scale(size, size);
      context.lineCap = 'round';
      context.lineJoin = 'round';
      if (prop.kind === 'battery') {
        context.fillStyle = '#303844';
        context.strokeStyle = '#c9d0dc';
        context.lineWidth = 0.06;
        context.beginPath();
        context.roundRect(-0.86, -0.42, 1.72, 0.84, 0.14);
        context.fill();
        context.stroke();
        context.fillStyle = '#d18f58';
        context.fillRect(0.52, -0.39, 0.26, 0.78);
        context.fillRect(0.87, -0.17, 0.13, 0.34);
        context.strokeStyle = '#f3ded0';
        context.beginPath();
        context.moveTo(0.07, 0);
        context.lineTo(0.37, 0);
        context.moveTo(0.22, -0.15);
        context.lineTo(0.22, 0.15);
        context.moveTo(-0.57, 0);
        context.lineTo(-0.27, 0);
        context.stroke();
      } else {
        context.strokeStyle = '#cc755d';
        context.lineWidth = 0.14;
        context.beginPath();
        context.moveTo(-0.93, 0.31);
        context.lineTo(-0.47, 0.31);
        context.bezierCurveTo(-0.1, 0.31, -0.19, -0.32, 0.22, -0.32);
        context.lineTo(0.92, -0.32);
        context.stroke();
        context.strokeStyle = '#d5b898';
        context.lineWidth = 0.08;
        context.beginPath();
        context.moveTo(-0.99, 0.31);
        context.lineTo(-0.84, 0.31);
        context.moveTo(0.85, -0.32);
        context.lineTo(1, -0.32);
        context.stroke();
      }
    }
    context.restore();
    if (handles) {
      context.save();
      context.fillStyle = '#252d39c0';
      context.strokeStyle = selected === prop.id ? '#fff' : '#afbacb99';
      context.lineWidth = selected === prop.id ? 2 : 1;
      context.beginPath();
      context.arc(center.x, center.y, 5, 0, Math.PI * 2);
      context.fill();
      context.stroke();
      context.restore();
    }
  }
}

export function DecorOverlay({
  props,
  view,
  skins,
  handles,
  selected,
}: {
  props: readonly DecorProp[];
  view: ViewTransform;
  skins: boolean;
  handles: boolean;
  selected?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height, cssWidth, cssHeight } = view.raster;
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context || cssWidth <= 0 || cssHeight <= 0) {
      return;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    context.setTransform(width / cssWidth, 0, 0, height / cssHeight, 0, 0);
    paintDecorProps(context, props, view, skins, handles, selected);
  }, [props, view, skins, handles, selected, width, height, cssWidth, cssHeight]);
  return (
    <canvas
      ref={canvas}
      class='explorer-decor-overlay'
      width={width}
      height={height}
      aria-hidden='true'
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    />
  );
}
