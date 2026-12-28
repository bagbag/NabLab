type Box = Readonly<{ x: number; y: number; halfWidth: number; halfHeight: number; rotation: number }>;
export type CampfireSkin = Readonly<{
  id: string;
  /** The picture of the fire (fields/field-campfire.wgsl) has the logs already. */
  pictured: boolean;
  logs: readonly (Box & Readonly<{ id: string }>)[];
  /** What acts on the air but is not drawn: the wandering embers and the evening air. */
  unseen: readonly string[];
}>;

/** A repeatable 0..1 for the `index`th crack. */
const scatter = (index: number, salt: number) => {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

/** The logs of a fire in the views that show only its air, and which of them is chosen. */
export function paintCampfire(
  context: CanvasRenderingContext2D,
  fire: CampfireSkin,
  selected: ReadonlySet<string>,
): void {
  for (const log of fire.logs) {
    if (!fire.pictured) {
      paintLog(context, log);
    }
    if (selected.has(log.id)) {
      const { x, y, halfWidth, halfHeight, rotation } = log;
      context.save();
      context.translate(x, y);
      context.rotate(rotation);
      context.strokeStyle = '#fff';
      context.lineWidth = 2;
      context.strokeRect(-halfWidth - 3, -halfHeight - 3, 2 * halfWidth + 6, 2 * halfHeight + 6);
      context.restore();
    }
  }
}

function paintLog(
  context: CanvasRenderingContext2D,
  { x, y, halfWidth: w, halfHeight: h, rotation }: Box,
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
  context.restore();
}
