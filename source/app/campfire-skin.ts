type Box = Readonly<{ x: number; y: number; halfWidth: number; halfHeight: number; rotation: number }>;
export type CampfireSkin = Box &
  Readonly<{
    id: string;
    logs: readonly (Box & Readonly<{ id: string }>)[];
    /** What acts on the air but is not drawn: the wandering embers and the night air. */
    unseen: readonly string[];
  }>;

/** A repeatable 0..1 for the `index`th star, tree or stone. */
const scatter = (index: number, salt: number) => {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

/** The clearing at night around a fire: the flames are the field, so everything here stands beside or in front of them. */
export function paintCampfire(
  context: CanvasRenderingContext2D,
  fire: CampfireSkin,
  selected: ReadonlySet<string>,
): void {
  const unit = 2 * fire.halfHeight;
  const ground = fire.halfHeight - 0.012 * unit;
  const reach = 6 * unit;
  const oval = (x: number, y: number, rx: number, ry: number) => {
    context.beginPath();
    context.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
    context.fill();
  };
  const glow = (x: number, y: number, radius: number, strength: number) => {
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, `rgba(255,150,64,${strength})`);
    gradient.addColorStop(0.35, `rgba(226,92,34,${0.4 * strength})`);
    gradient.addColorStop(1, 'rgba(200,70,20,0)');
    return gradient;
  };

  context.save();
  context.translate(fire.x, fire.y);
  context.rotate(fire.rotation);
  for (let star = 0; star < 260; star++) {
    const x = (scatter(star, 1) - 0.5) * 3.6 * unit;
    const y = ground - (0.32 + 1.1 * scatter(star, 2)) * unit;
    // The flames' own stretch of sky stays clear.
    if (Math.abs(x) < 0.2 * unit) {
      continue;
    }
    context.fillStyle = `rgba(214,226,255,${0.15 + 0.6 * scatter(star, 3) ** 3})`;
    oval(x, y, (0.6 + scatter(star, 4)) * 0.0011 * unit, (0.6 + scatter(star, 4)) * 0.0011 * unit);
  }
  // A crescent: the moon's lit rim, closed by a flatter arc through the same two tips.
  const moon = 0.036 * unit;
  const tip = { x: moon * Math.cos(0.58 * Math.PI), y: moon * Math.sin(0.58 * Math.PI) };
  const shift = 0.55 * moon;
  context.save();
  context.translate(0.52 * unit, ground - 0.8 * unit);
  context.rotate(0.45);
  context.fillStyle = '#e9ecf2';
  context.beginPath();
  context.arc(0, 0, moon, -0.58 * Math.PI, 0.58 * Math.PI);
  const inner = Math.atan2(tip.y, tip.x + shift);
  context.arc(-shift, 0, Math.hypot(tip.x + shift, tip.y), inner, -inner, true);
  context.fill();
  context.restore();

  // Two rows of firs, lighter behind; the near ones catch a little firelight on the side facing it.
  for (const [row, color, height] of [
    [0, '#152132', 0.3],
    [1, '#0a111b', 0.42],
  ] as const) {
    for (let tree = 0; tree < 26; tree++) {
      const side = tree % 2 ? 1 : -1;
      const x = side * (0.4 + 0.1 * row + (tree >> 1) * 0.115 + 0.06 * scatter(tree, 5 + row)) * unit;
      const tall = height * (0.65 + 0.5 * scatter(tree, 7 + row)) * unit;
      const wide = 0.2 * tall;
      const lit = context.createLinearGradient(x - side * wide, 0, x + side * 0.3 * wide, 0);
      lit.addColorStop(0, row && Math.abs(x) < 0.85 * unit ? '#3d261d' : color);
      lit.addColorStop(0.7, color);
      context.fillStyle = lit;
      context.beginPath();
      for (let tier = 0; tier < 4; tier++) {
        const top = ground - tall * (1 - 0.2 * tier);
        const half = wide * (0.45 + 0.19 * tier);
        context.moveTo(x, top);
        context.lineTo(x + half, top + 0.36 * tall);
        context.lineTo(x - half, top + 0.36 * tall);
      }
      context.rect(x - 0.08 * wide, ground - 0.1 * tall, 0.16 * wide, 0.12 * tall);
      context.fill();
    }
  }

  // A tent at the edge of the light.
  const tent = -0.44 * unit;
  const ridge = ground - 0.19 * unit;
  const canvas = context.createLinearGradient(tent - 0.16 * unit, 0, tent + 0.14 * unit, 0);
  canvas.addColorStop(0, '#1d2b2c');
  canvas.addColorStop(0.55, '#3f4a37');
  canvas.addColorStop(1, '#a8683a');
  context.fillStyle = canvas;
  context.beginPath();
  context.moveTo(tent - 0.17 * unit, ground + 0.004 * unit);
  context.lineTo(tent - 0.03 * unit, ridge);
  context.lineTo(tent + 0.13 * unit, ground + 0.004 * unit);
  context.fill();
  context.fillStyle = '#1a1512';
  context.beginPath();
  context.moveTo(tent + 0.005 * unit, ground + 0.004 * unit);
  context.lineTo(tent - 0.03 * unit, ridge + 0.03 * unit);
  context.lineTo(tent + 0.07 * unit, ground + 0.004 * unit);
  context.fill();

  context.fillStyle = '#0d1210';
  context.fillRect(-reach, ground, 2 * reach, reach);
  context.save();
  context.beginPath();
  context.rect(-reach, ground, 2 * reach, reach);
  context.clip();
  context.scale(1, 0.22);
  context.fillStyle = glow(0, ground / 0.22, 0.8 * unit, 0.55);
  context.fillRect(-reach, ground / 0.22, 2 * reach, reach / 0.22);
  context.restore();
  // Grass at the light's edge breaks the straight horizon.
  context.lineWidth = Math.max(1, 0.0016 * unit);
  context.strokeStyle = '#1c2419';
  context.beginPath();
  for (let blade = 0; blade < 240; blade++) {
    const x = (scatter(blade, 11) - 0.5) * 3.4 * unit;
    if (Math.abs(x) > 0.3 * unit) {
      context.moveTo(x, ground + 0.004 * unit);
      context.lineTo(
        x + (scatter(blade, 12) - 0.5) * 0.012 * unit,
        ground - 0.018 * unit * scatter(blade, 13),
      );
    }
  }
  context.stroke();
  context.restore();

  for (const log of fire.logs) {
    paintLog(context, log, selected.has(log.id));
  }

  context.save();
  context.translate(fire.x, fire.y);
  context.rotate(fire.rotation);
  for (let stone = 0; stone < 11; stone++) {
    const along = stone / 10 - 0.5;
    const x = along * 0.62 * unit;
    const r = (0.02 + 0.012 * scatter(stone, 21)) * unit;
    const y = ground + (0.012 + 0.03 * (1 - 4 * along * along)) * unit;
    const lit = context.createLinearGradient(0, y - 0.75 * r, 0, y + 0.75 * r);
    lit.addColorStop(0, Math.abs(along) < 0.42 ? '#c07a4c' : '#8a6550');
    lit.addColorStop(0.35, '#4d4744');
    lit.addColorStop(1, '#1b1d20');
    context.fillStyle = lit;
    oval(x, y, r, 0.72 * r);
  }
  context.restore();
}

function paintLog(
  context: CanvasRenderingContext2D,
  { x, y, halfWidth: w, halfHeight: h, rotation }: Box,
  selected: boolean,
): void {
  context.save();
  context.translate(x, y);
  context.rotate(rotation);
  const bark = context.createLinearGradient(0, -h, 0, h);
  bark.addColorStop(0, '#9c5526');
  bark.addColorStop(0.22, '#5a3420');
  bark.addColorStop(0.7, '#2f1d15');
  bark.addColorStop(1, '#1a110d');
  context.beginPath();
  context.roundRect(-w, -h, 2 * w, 2 * h, 0.45 * h);
  context.fillStyle = bark;
  context.fill();
  context.save();
  context.clip();
  context.lineWidth = Math.max(1, 0.07 * h);
  for (let crack = 0; crack < 26; crack++) {
    const from = (scatter(crack, 31) * 2 - 1) * w;
    const at = (scatter(crack, 32) * 1.7 - 0.85) * h;
    const long = (0.05 + 0.14 * scatter(crack, 33)) * w;
    // The bark still burns where the fire sits; the ends are only charred.
    const hot = Math.abs(from) < 0.6 * w && scatter(crack, 34) > 0.45;
    context.strokeStyle = hot ? `rgba(255,${120 + 70 * scatter(crack, 35)},40,.85)` : 'rgba(12,7,5,.7)';
    context.beginPath();
    context.moveTo(from, at);
    context.quadraticCurveTo(from + long / 2, at + (scatter(crack, 36) - 0.5) * 0.35 * h, from + long, at);
    context.stroke();
  }
  context.restore();
  // The sawn end.
  context.translate(w - 0.1 * h, 0);
  for (const [share, color] of [
    [1, '#7a4a2a'],
    [0.82, '#c08a55'],
    [0.55, '#a87142'],
    [0.42, '#c08a55'],
    [0.16, '#8d5a33'],
  ] as const) {
    context.fillStyle = color;
    context.beginPath();
    context.ellipse(0, 0, 0.42 * h * share, h * share, 0, 0, 2 * Math.PI);
    context.fill();
  }
  context.translate(0.1 * h - w, 0);
  if (selected) {
    context.strokeStyle = '#fff';
    context.lineWidth = 2;
    context.strokeRect(-w - 3, -h - 3, 2 * w + 6, 2 * h + 6);
  }
  context.restore();
}
