import type { DecorProp } from '../model/scene-presentation';
import { clearEdges, viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { SceneSprite } from './scene-callout-plan';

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
      } else if (prop.route) {
        const [first, ...rest] = prop.route;
        context.beginPath();
        context.moveTo(first.x, first.y);
        rest.forEach(({ x, y }) => context.lineTo(x, y));
        context.strokeStyle = '#18212c';
        context.lineWidth = Math.min(0.12, 4 / size);
        context.stroke();
        context.strokeStyle = '#d3a97a';
        context.lineWidth = Math.min(0.07, 1.5 / size);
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

export function paintSceneCallouts(
  context: CanvasRenderingContext2D,
  callouts: readonly SceneSprite[],
  view: ViewTransform,
): void {
  const { cssHeight } = view.raster;
  const pane = clearEdges(view.raster);
  // Compact stills keep the same labels but give their geometry more of the pane; a big screen gets bigger ones.
  const scale = Math.max(0.55, Math.min(1, cssHeight / 360), cssHeight / 1080);
  const badgeHeight = 20 * scale;
  context.save();
  context.font = `500 ${12 * scale}px system-ui`;
  context.textBaseline = 'middle';
  context.textAlign = 'left';
  let previousLowerBadge = -Infinity;
  for (const callout of callouts) {
    if (!('point' in callout)) {
      continue;
    }
    const { point, text, opacity, ground, labelAt, preferLeft } = callout;
    const width = Math.min(
      pane.right - pane.left - 4,
      context.measureText(text).width + (ground ? 36 : 16) * scale,
    );
    if (width < 18 * scale || cssHeight < badgeHeight + 4) {
      continue;
    }
    const gap = 12 * scale;
    const rightOfAnchor =
      point.x + gap + width <= pane.right - 2 && (!preferLeft || point.x - gap - width < pane.left + 2);
    const left = Math.max(
      pane.left + 2,
      Math.min(
        pane.right - width - 2,
        labelAt
          ? Math.max(labelAt.x - width / 2, previousLowerBadge + 4 * scale)
          : rightOfAnchor
            ? point.x + gap
            : point.x - gap - width,
      ),
    );
    const top = Math.max(
      2,
      Math.min(cssHeight - badgeHeight - 2, labelAt ? labelAt.y + gap : point.y - 28 * scale),
    );
    if (labelAt) {
      previousLowerBadge = left + width;
    }
    context.globalAlpha = opacity;
    context.lineWidth = scale;
    context.strokeStyle = '#e4dfd5';
    context.beginPath();
    context.moveTo(point.x, point.y);
    if (labelAt) {
      context.lineTo(labelAt.x, labelAt.y);
      context.lineTo(left + width / 2, top);
    } else {
      context.lineTo(left + (rightOfAnchor ? 4 * scale : width - 4 * scale), top + badgeHeight - 2 * scale);
    }
    context.stroke();
    context.fillStyle = '#16191fe8';
    context.beginPath();
    context.roundRect(left, top, width, badgeHeight, 4 * scale);
    context.fill();
    context.strokeStyle = '#e4dfd565';
    context.stroke();
    context.fillStyle = '#f5f0e8';
    if (ground) {
      const x = left + 12 * scale;
      context.strokeStyle = '#e4dfd5';
      context.beginPath();
      context.moveTo(x, top + 5 * scale);
      context.lineTo(x, top + 10 * scale);
      for (let tier = 0; tier < 3; tier++) {
        const reach = (5 - tier * 2) * scale;
        const y = top + (10 + tier * 2) * scale;
        context.moveTo(x - reach, y);
        context.lineTo(x + reach, y);
      }
      context.stroke();
    }
    const offset = (ground ? 24 : 8) * scale;
    if (width > offset + 6 * scale) {
      context.fillText(text, left + offset, top + badgeHeight / 2, width - offset - 6 * scale);
    }
  }
  context.restore();
}
