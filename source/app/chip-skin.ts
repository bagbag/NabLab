import { chipLayout } from '../model/chip-scene';
import { sourceShare } from '../model/grid-field';
import type { Box } from '../model/heat-shapes';
import type { ViewTransform } from '../model/view-transform';
import { pens, pill, type SkinPlace } from './skin-pens';

type Spot = Readonly<{ x: number; y: number }>;
/** A chip on its board under a tower cooler with a fan at its side; every temperature is the field's. */
export type ChipSkin = SkinPlace &
  Readonly<{
    fins: readonly Box[];
    /** World units a second. */
    fan: Spot & Readonly<{ speed: number }>;
    fluff: Spot;
    /** The scene's clock, which turns the fan. */
    time: number;
    /** The shown colour of the coldest air as `red,green,blue`; undefined while the field is hidden. */
    cold?: string;
    /** The chip's and that of the air as it leaves the fins, °C. */
    temperatures?: readonly number[];
  }>;

const { base, chip, board, pipes, width, height, tooHot, room, out } = chipLayout;
const fanSize = { x: chipLayout.fan[2] - chipLayout.fan[0], y: chipLayout.fan[3] - chipLayout.fan[1] };
/** The fan's turn so far, carried on from paint to paint, so a new speed does not make it jump. */
const spin = { time: 0, turn: 0 };
/** A fixed scatter, 0 to 1. */
const scatter = (k: number, salt: number) => {
  const wave = Math.sin(k * 127.1 + salt * 311.7) * 43758.5453;
  return wave - Math.floor(wave);
};

export function paintChip(context: CanvasRenderingContext2D, skin: ChipSkin, view: ViewTransform): void {
  const { cssWidth, cssHeight } = view.raster;
  const { unit, fins } = skin;
  const reach = (2 * (cssWidth + cssHeight)) / unit;
  const { linear, circle, box } = pens(context);
  const [temperature = room, leaving] = skin.temperatures ?? [];
  const share = sourceShare(temperature, tooHot);
  const rect = (color: string | CanvasGradient, [left, top, right, bottom]: Box) => {
    context.fillStyle = color;
    context.fillRect(left, top, right - left, bottom - top);
  };

  const passed = skin.time - spin.time;
  spin.turn += passed > 0 && passed < 0.5 ? passed * 18 * skin.fan.speed : 0;
  spin.time = skin.time;

  context.save();
  context.translate(skin.x, skin.y);
  context.rotate(skin.rotation);
  // World units from the middle of the grid.
  context.scale(unit, unit);
  if (skin.cold) {
    paintRoomAir(skin.cold);
  }
  paintBoard();
  paintPipes();
  paintFluff();
  fins.forEach((fin) => paintMetal(fin));
  paintMetal(base);
  paintMetal(chip);
  paintFan();
  const middle = (chip[0] + chip[2]) / 2;
  if (skin.temperatures) {
    const slowed = share < 1 ? `, slowed to ${Math.round(100 * share)} %` : '';
    pill(context, unit, middle, board[1] + 0.029, `Chip ${temperature} °C${slowed}`, { alarm: share < 1 });
  }
  if (leaving !== undefined) {
    context.fillStyle = '#ffffff';
    circle(out.x, out.y, 0.004);
    context.fill();
    pill(context, unit, out.x + 0.014, out.y, `Air ${leaving} °C`, { align: 'left' });
  }
  context.restore();

  /** The calculated air fades into the room's, so no box shows. */
  function paintRoomAir(cold: string) {
    const [x, y, fade] = [width / 2, height / 2, 0.17];
    const thinning = [1, 0.9, 0.65, 0.35, 0.1, 0].map((alpha) => `rgba(${cold},${alpha})`);
    for (const side of [-1, 1]) {
      context.fillStyle = linear(side * x, 0, side * (x - fade), 0, thinning);
      context.fillRect(side > 0 ? x - fade : -reach, -reach, reach - x + fade, 2 * reach);
    }
    context.fillStyle = linear(0, -y, 0, fade - y, thinning);
    context.fillRect(-reach, -reach, 2 * reach, reach - y + fade);
  }

  function paintBoard() {
    const top = board[1];
    rect(linear(0, top, 0, top + 0.16, ['#1a222c', '#101722']), [-reach, top, reach, reach]);
    rect(linear(0, top, 0, top + 0.058, ['#3f9a6b', '#1f6a47', '#0f4530']), [
      -reach,
      top,
      reach,
      top + 0.058,
    ]);
    rect('rgba(210,255,225,.35)', [-reach, top, reach, top + 0.0015]);
    // Copper tracks in the board, and the pins under the chip.
    for (const y of [0.018, 0.04]) {
      rect('rgba(217,170,90,.4)', [-reach, top + y, reach, top + y + 0.0018]);
    }
    context.fillStyle = '#e0bd68';
    for (let x = chip[0] + 0.008; x < chip[2]; x += 0.016) {
      context.fillRect(x - 0.002, top + 0.058, 0.004, 0.008);
    }
    // Other parts stand on it, clear of the wind.
    for (const [x, tall] of [
      [-0.86, 0.07],
      [-0.8, 0.07],
      [-0.62, 0.045],
      [0.62, 0.045],
      [0.78, 0.07],
      [0.84, 0.07],
    ]) {
      context.fillStyle = linear(x, 0, x + 0.042, 0, ['#5e6873', '#cfd6dc', '#8c96a1', '#4d5660']);
      box(x, top - tall, 0.042, tall, 0.006);
      context.fill();
      rect('#27303a', [x, top - 0.01, x + 0.042, top]);
    }
    for (const x of [-0.74, -0.5, 0.16, 0.34, 0.7]) {
      context.fillStyle = '#0d1217';
      box(x, top - 0.016, 0.05, 0.016, 0.002);
      context.fill();
    }
  }

  /** Copper pipes stand behind the fins and show between them. */
  function paintPipes() {
    for (const [left, top, right] of pipes) {
      const copper = linear(left, 0, right, 0, [
        'rgba(60,20,6,.75)',
        'rgba(214,122,72,.6)',
        'rgba(255,222,190,.8)',
        'rgba(196,100,54,.6)',
        'rgba(54,18,6,.8)',
      ]);
      context.fillStyle = copper;
      context.beginPath();
      context.roundRect(left, top - 0.016, right - left, base[1] - top + 0.016, [0.012, 0.012, 0, 0]);
      context.fill();
    }
  }

  /** Light from above on metal that keeps the colour of its temperature. */
  function paintMetal([left, top, right, bottom]: Box) {
    context.fillStyle = linear(0, top, 0, bottom, [
      'rgba(255,255,255,.62)',
      'rgba(255,255,255,.16)',
      'rgba(8,10,24,.12)',
      'rgba(8,10,24,.5)',
    ]);
    box(left, top, right - left, bottom - top, 0.0022);
    context.fill();
    context.strokeStyle = 'rgba(8,12,28,.7)';
    context.lineWidth = 0.0012;
    context.stroke();
  }

  function paintFluff() {
    const { radius } = chipLayout.fluff;
    context.save();
    context.translate(skin.fluff.x, skin.fluff.y);
    const body = context.createRadialGradient(-0.3 * radius, -0.3 * radius, 0.1 * radius, 0, 0, radius);
    body.addColorStop(0, 'rgba(206,202,194,.75)');
    body.addColorStop(1, 'rgba(118,114,110,.5)');
    context.fillStyle = body;
    circle(0, 0, 0.94 * radius);
    context.fill();
    context.lineCap = 'round';
    context.lineWidth = 0.0013;
    for (const [salt, color] of [
      [1, 'rgba(238,234,226,.6)'],
      [2, 'rgba(70,68,70,.5)'],
    ] as const) {
      context.strokeStyle = color;
      context.beginPath();
      for (let k = 0; k < 90; k++) {
        const angle = 2 * Math.PI * scatter(k, salt);
        const from = radius * Math.sqrt(scatter(k, salt + 2));
        const curl = angle + 1.2 + 2.4 * scatter(k, salt + 4);
        const [x, y] = [from * Math.cos(angle), from * Math.sin(angle)];
        const long = radius * (0.25 + 0.3 * scatter(k, salt + 6));
        context.moveTo(x, y);
        context.quadraticCurveTo(
          x + long * Math.cos(curl),
          y + long * Math.sin(curl),
          x + long * Math.cos(curl + 1.3),
          y + long * Math.sin(curl + 1.3),
        );
      }
      context.stroke();
    }
    context.restore();
  }

  /** Seen from its side: the blades pass up in front and come back down behind. */
  function paintFan() {
    const [w, h] = [fanSize.x / 2, fanSize.y / 2];
    context.save();
    context.translate(skin.fan.x, skin.fan.y);
    context.fillStyle = 'rgba(12,18,34,.35)';
    context.fillRect(-w, -h, 2 * w, 2 * h);
    const [blades, tip, root, chord, pitch] = [7, h - 0.018, 0.05, 0.05, 0.6];
    // The faster it turns, the more a blade blurs along its way.
    const smear = 0.16 * skin.fan.speed;
    context.lineWidth = 0.001;
    // The farthest first, so of two neighbours the nearer covers the other: the upper one below the middle, the lower above.
    const turns = Array.from({ length: blades }, (_, k) => spin.turn + (2 * Math.PI * k) / blades).sort(
      (one, other) => Math.sin(one) - Math.sin(other),
    );
    const behind = turns.filter((turn) => Math.sin(turn) <= 0);
    behind.forEach(paintBlade);
    context.fillStyle = linear(0, -root, 0, root, ['#6b7784', '#2d3640', '#151a20']);
    box(-0.7 * w, -root, 1.4 * w, 2 * root, 0.008);
    context.fill();
    turns.slice(behind.length).forEach(paintBlade);
    // The frame.
    context.fillStyle = linear(-w, 0, w, 0, ['#39434f', '#2a323c', '#1a2028']);
    for (const side of [-1, 1]) {
      box(-w, side > 0 ? h - 0.016 : -h, 2 * w, 0.016, 0.004);
      context.fill();
      context.fillRect(side > 0 ? w - 0.004 : -w, -h, 0.004, 2 * h);
    }
    context.restore();

    function paintBlade(turn: number) {
      for (let trail = 3; trail >= 0; trail--) {
        const angle = turn - trail * smear;
        const [along, near] = [Math.cos(angle), Math.sin(angle)];
        const [x, y] = [0.8 * chord * Math.sin(pitch), chord * Math.cos(pitch) * near];
        // Brightest right in front, and steady as it passes to the back.
        const light = 40 + 130 * ((1 + near) / 2) ** 2;
        const alpha = 0.9 * 0.5 ** trail;
        const shade = (by: number) => `rgba(${light * by - 14},${light * by},${light * by + 16},${alpha})`;
        context.fillStyle = linear(-x, 0, x, 0, [shade(1.35), shade(0.95), shade(0.55)]);
        context.strokeStyle = `rgba(10,14,22,${0.8 * alpha})`;
        context.beginPath();
        context.moveTo(-0.7 * x, root * along + 0.7 * y);
        context.quadraticCurveTo(-1.1 * x, 0.6 * tip * along + 1.2 * y, -x, tip * along + 0.6 * y);
        context.lineTo(x, tip * along - 0.6 * y);
        context.quadraticCurveTo(0.9 * x, 0.6 * tip * along - 0.4 * y, 0.7 * x, root * along - 0.7 * y);
        context.closePath();
        context.fill();
        context.stroke();
      }
    }
  }
}
