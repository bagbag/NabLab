import { cloakLayout } from '../model/cloak-scene';
import type { ViewTransform } from '../model/view-transform';
import { clipAround, pens, pill, type SkinPlace } from './skin-pens';

/** A metal plate between a hot and a cold edge, with a bare and a cloaked box in it; the plate is the field. */
export type CloakSkin = SkinPlace &
  Readonly<{
    /** The hot edge, °C. */
    hot: number;
    /** The boxes' middles from the plate's, in world units. */
    bare: Readonly<{ x: number; y: number }>;
    cloaked: Readonly<{ x: number; y: number }>;
    /** Whether the cloaked box has its ring. */
    on: boolean;
  }>;

const { width, height, edge, box: size, ring } = cloakLayout;

export function paintCloak(context: CanvasRenderingContext2D, skin: CloakSkin, view: ViewTransform): void {
  const { cssWidth, cssHeight } = view.raster;
  const { unit } = skin;
  const reach = (2 * (cssWidth + cssHeight)) / unit;
  const { linear, circle, box } = pens(context);
  const [left, top] = [-width / 2, -height / 2];

  context.save();
  context.translate(skin.x, skin.y);
  context.rotate(skin.rotation);
  // World units from the middle of the plate.
  context.scale(unit, unit);

  context.save();
  clipAround(context, reach, () => context.rect(left, top + edge, width, height - 2 * edge));
  context.fillStyle = linear(0, -0.7, 0, 0.7, ['#cfd3d6', '#a9aeb3']);
  context.fillRect(-reach, -reach, 2 * reach, 2 * reach);
  context.shadowColor = 'rgba(20,25,30,.5)';
  context.shadowBlur = 0.03 * unit;
  context.fillStyle = '#59616a';
  box(left - 0.02, top - 0.02, width + 0.04, height + 0.04, 0.02);
  context.fill();
  context.shadowColor = 'transparent';
  // A heater along the top, and ice along the bottom.
  const glow = Math.max(0, Math.min(1, (skin.hot - 20) / 80));
  context.fillStyle = '#3a2a28';
  context.fillRect(left, top, width, edge);
  context.strokeStyle = `rgb(${110 + 145 * glow},${60 + 70 * glow},50)`;
  context.lineWidth = 0.01;
  context.beginPath();
  for (let k = 0; k <= 1200; k++) {
    context.lineTo(left + 0.01 + ((width - 0.02) * k) / 1200, top + edge / 2 + 0.013 * Math.sin(k * 0.22));
  }
  context.stroke();
  context.fillStyle = '#9fd0ee';
  context.fillRect(left, -top - edge, width, edge);
  for (let k = 0; k < 24; k++) {
    const x = left + (k * width) / 24;
    context.fillStyle = linear(x, -top - edge, x + 0.05, -top, ['#f4fbff', '#a8d8f3']);
    box(x + 0.003, -top - edge + 0.004, width / 24 - 0.006, edge - 0.008, 0.008);
    context.fill();
  }
  context.restore();

  const { bare, cloaked, on } = skin;
  context.save();
  context.beginPath();
  context.rect(left, top + edge, width, height - 2 * edge);
  context.clip();
  if (on) {
    context.save();
    context.beginPath();
    context.arc(cloaked.x, cloaked.y, ring, 0, 2 * Math.PI);
    context.arc(cloaked.x, cloaked.y, size, 0, 2 * Math.PI, true);
    context.fillStyle = 'rgba(224,138,86,.32)';
    context.fill();
    context.restore();
    context.lineWidth = 0.005;
    context.strokeStyle = '#e08a56';
    circle(cloaked.x, cloaked.y, ring);
    context.stroke();
  }
  for (const [{ x, y }, name] of [
    [bare, 'Bare'],
    [cloaked, on ? 'Cloaked' : 'Cloak off'],
  ] as const) {
    context.save();
    context.translate(x, y);
    context.shadowColor = 'rgba(0,0,0,.5)';
    context.shadowBlur = 0.015 * unit;
    // Foam in a white shell: no heat gets in.
    context.fillStyle = linear(-size, -size, size, size, ['#ffffff', '#cdd5dc']);
    // It covers the stepped edge of the nodes.
    circle(0, 0, size + 0.009);
    context.fill();
    context.shadowColor = 'transparent';
    context.fillStyle = '#e9eef2';
    circle(0, 0, 0.8 * size);
    context.fill();
    pill(context, unit, 0, 0, name);
    context.restore();
  }
  context.restore();
  pill(context, unit, left + 0.02, top + edge / 2, `${skin.hot} °C`, { align: 'left' });
  pill(context, unit, left + 0.02, -top - edge / 2, '0 °C', { align: 'left' });
}
