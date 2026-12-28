/** `ground` has no appearance of its own. */
export const growthThings = ['ground', 'ice-seed'] as const;
export type GrowthThing = (typeof growthThings)[number];
export type GrowthPart = Readonly<{
  id: string;
  round: boolean;
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
  rotation: number;
}>;
export type GrowthSkin = Readonly<{
  /** Everything of the scene this paints, or leaves out on purpose: no markers over it. */
  covers: readonly string[];
  /** CSS pixels per world unit. */
  scale: number;
  things: readonly Readonly<{ id: string; kind: GrowthThing; parts: readonly GrowthPart[] }>[];
}>;

/** A repeatable 0..1 for the `index`th puff or blade. */
const scatter = (index: number, salt: number) => {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

/** What stands around a growth. The field draws the growth itself. */
export function paintGrowthSkin(
  context: CanvasRenderingContext2D,
  skin: GrowthSkin,
  selected: ReadonlySet<string>,
): void {
  const { scale } = skin;
  for (const { id, kind, parts } of skin.things) {
    const [first] = parts;
    if (!first) {
      continue;
    }
    context.save();
    // The rim round a crystal is not drawn.
    if (kind === 'ice-seed') {
      paintSeed(context, first, scale);
    }
    context.restore();
    if (selected.has(id) || parts.some((part) => selected.has(part.id))) {
      const left = Math.min(...parts.map(({ x, halfWidth }) => x - halfWidth)) - 6;
      const right = Math.max(...parts.map(({ x, halfWidth }) => x + halfWidth)) + 6;
      const top = Math.min(...parts.map(({ y, halfHeight }) => y - halfHeight)) - 6;
      const bottom = Math.max(...parts.map(({ y, halfHeight }) => y + halfHeight)) + 6;
      context.strokeStyle = '#fff';
      context.lineWidth = 2;
      context.beginPath();
      context.roundRect(left, top, right - left, bottom - top, 6);
      context.stroke();
    }
  }
}

/** The body of a storm cloud, dark below and lit a little from above. */
export function paintCloudPuffs(
  context: CanvasRenderingContext2D,
  lobes: readonly Readonly<{ x: number; y: number; halfWidth: number }>[],
): void {
  const puff = (x: number, y: number, r: number, color: string, strength: number) => {
    const shade = context.createRadialGradient(x, y, 0, x, y, r);
    shade.addColorStop(0, `rgba(${color},${strength})`);
    shade.addColorStop(0.55, `rgba(${color},${0.75 * strength})`);
    shade.addColorStop(1, `rgba(${color},0)`);
    context.fillStyle = shade;
    context.beginPath();
    context.arc(x, y, r, 0, 2 * Math.PI);
    context.fill();
  };
  // A dark body, then small billows lit a little from above.
  for (const { x, y, halfWidth: r } of lobes) {
    puff(x, y - 0.1 * r, 1.45 * r, '34,38,64', 0.66);
  }
  lobes.forEach(({ x, y, halfWidth: r }, lobe) => {
    for (let k = 0; k < 11; k++) {
      const seed = 11 * lobe + k;
      const turn = 2 * Math.PI * scatter(seed, 1);
      const out = r * Math.sqrt(scatter(seed, 2));
      const up = Math.sin(turn) * 0.72;
      const shade = Math.round(66 - 28 * up + 10 * scatter(seed, 4));
      puff(
        x + 1.05 * out * Math.cos(turn),
        y + out * up,
        r * (0.34 + 0.34 * scatter(seed, 3)),
        `${shade},${shade + 5},${shade + 27}`,
        0.42,
      );
    }
  });
  // The underside reaches the edge of what the cloud conducts, where a bolt sets out: it starts inside the cloud.
  for (const { x, y, halfWidth: r } of lobes) {
    puff(x, y + 0.55 * r, 0.75 * r, '38,42,70', 0.75);
  }
}

function paintSeed(context: CanvasRenderingContext2D, { x, y }: GrowthPart, scale: number): void {
  const r = Math.max(7, 0.016 * scale);
  const ice = context.createLinearGradient(x - r, y - r, x + r, y + r);
  ice.addColorStop(0, '#ffffff');
  ice.addColorStop(0.5, '#b8ecf7');
  ice.addColorStop(1, '#4aa3c4');
  context.fillStyle = ice;
  context.strokeStyle = '#e9fbff';
  context.lineWidth = Math.max(1, 0.0014 * scale);
  context.beginPath();
  for (let corner = 0; corner < 6; corner++) {
    const turn = (Math.PI * corner) / 3 + Math.PI / 6;
    context.lineTo(x + r * Math.cos(turn), y + r * Math.sin(turn));
  }
  context.closePath();
  context.fill();
  for (let corner = 0; corner < 3; corner++) {
    const turn = (Math.PI * corner) / 3 + Math.PI / 6;
    context.moveTo(x - r * Math.cos(turn), y - r * Math.sin(turn));
    context.lineTo(x + r * Math.cos(turn), y + r * Math.sin(turn));
  }
  context.stroke();
}
