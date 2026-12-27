/** In painting order; `ground` is a box without an appearance of its own. */
export const growthThings = ['ground', 'house', 'tree', 'lightning-rod', 'storm-cloud', 'ice-seed'] as const;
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

/** What stands around a growth. The field draws the growth itself, and a storm's cloud is thin enough for a flash to light it from inside. */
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
    switch (kind) {
      case 'storm-cloud':
        paintCloud(context, parts, scale);
        break;
      case 'lightning-rod':
        paintRod(context, first, scale);
        break;
      case 'house':
        paintHouse(context, first, scale);
        break;
      case 'tree':
        paintTree(context, parts, scale);
        break;
      case 'ice-seed':
        paintSeed(context, first, scale);
        break;
      case 'ground':
        // The rim round a crystal is not drawn.
        if (!first.round) {
          paintGround(context, first, scale);
        }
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

function paintCloud(context: CanvasRenderingContext2D, lobes: readonly GrowthPart[], scale: number): void {
  paintCloudPuffs(context, lobes);
  // Rain hangs below it.
  context.strokeStyle = 'rgba(150,165,215,.1)';
  context.lineWidth = Math.max(0.75, 0.0011 * scale);
  context.beginPath();
  const left = Math.min(...lobes.map(({ x, halfWidth }) => x - halfWidth));
  const right = Math.max(...lobes.map(({ x, halfWidth }) => x + halfWidth));
  const base = Math.max(...lobes.map(({ y, halfWidth }) => y + halfWidth));
  for (let drop = 0; drop < (200 * (right - left)) / scale; drop++) {
    const x = left + scatter(drop, 11) * (right - left);
    const y = base + 0.7 * scatter(drop, 12) * scale;
    const long = (0.015 + 0.025 * scatter(drop, 13)) * scale;
    context.moveTo(x, y);
    context.lineTo(x - 0.16 * long, y + long);
  }
  context.stroke();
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

function paintGround(context: CanvasRenderingContext2D, earth: GrowthPart, scale: number): void {
  const top = earth.y - earth.halfHeight;
  // The last light on the horizon, thin enough for the bolt to stay the brightest thing.
  const dusk = context.createLinearGradient(0, top - 0.5 * scale, 0, top);
  dusk.addColorStop(0, 'rgba(92,70,130,0)');
  dusk.addColorStop(0.6, 'rgba(126,82,132,.2)');
  dusk.addColorStop(1, 'rgba(214,122,104,.42)');
  context.fillStyle = dusk;
  context.fillRect(earth.x - 2 * earth.halfWidth, top - 0.5 * scale, 4 * earth.halfWidth, 0.5 * scale);
  const shade = context.createLinearGradient(0, top, 0, top + 0.09 * scale);
  shade.addColorStop(0, '#2a3a33');
  shade.addColorStop(1, '#111a1a');
  context.fillStyle = shade;
  context.fillRect(earth.x - 2 * earth.halfWidth, top, 4 * earth.halfWidth, 3 * scale);
  context.strokeStyle = '#2e4238';
  context.lineWidth = Math.max(1, 0.0016 * scale);
  context.beginPath();
  for (let blade = 0; blade < 420; blade++) {
    const x = earth.x + (scatter(blade, 21) - 0.5) * 3 * scale;
    context.moveTo(x, top + 1);
    context.lineTo(x + (scatter(blade, 22) - 0.5) * 0.01 * scale, top - 0.014 * scale * scatter(blade, 23));
  }
  context.stroke();
}

function paintRod(context: CanvasRenderingContext2D, pole: GrowthPart, scale: number): void {
  context.translate(pole.x, pole.y);
  context.rotate(pole.rotation);
  const { halfWidth: w, halfHeight: h } = pole;
  const metal = context.createLinearGradient(-w, 0, w, 0);
  metal.addColorStop(0, '#6d7690');
  metal.addColorStop(0.4, '#d7deef');
  metal.addColorStop(1, '#4b5268');
  context.fillStyle = metal;
  context.beginPath();
  context.moveTo(-w, h);
  context.lineTo(-0.75 * w, -h + 4 * w);
  context.lineTo(0, -h);
  context.lineTo(0.75 * w, -h + 4 * w);
  context.lineTo(w, h);
  context.fill();
  context.fillStyle = '#3a4153';
  context.beginPath();
  context.roundRect(-4.5 * w, h - 0.018 * scale, 9 * w, 0.02 * scale, w);
  context.fill();
}

function paintHouse(context: CanvasRenderingContext2D, walls: GrowthPart, scale: number): void {
  context.translate(walls.x, walls.y);
  context.rotate(walls.rotation);
  const { halfWidth: w, halfHeight: h } = walls;
  const peak = -h - 0.075 * scale;
  context.fillStyle = '#2b2a3c';
  context.fillRect(0.45 * w, peak + 0.012 * scale, 0.17 * w, 0.05 * scale);
  const plaster = context.createLinearGradient(-w, 0, w, 0);
  plaster.addColorStop(0, '#6d6a86');
  plaster.addColorStop(1, '#464560');
  context.fillStyle = plaster;
  context.beginPath();
  context.moveTo(-w, h);
  context.lineTo(-w, -h);
  context.lineTo(0, peak);
  context.lineTo(w, -h);
  context.lineTo(w, h);
  context.fill();
  context.strokeStyle = '#241f30';
  context.lineWidth = 0.013 * scale;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(-1.14 * w, -h + 0.006 * scale);
  context.lineTo(0, peak);
  context.lineTo(1.14 * w, -h + 0.006 * scale);
  context.stroke();
  // Somebody is home.
  const pane = 0.4 * h;
  for (const x of [-0.55 * w, 0.55 * w]) {
    const glow = context.createRadialGradient(x, 0, 0, x, 0, 3.4 * pane);
    glow.addColorStop(0, 'rgba(255,190,96,.4)');
    glow.addColorStop(1, 'rgba(255,170,70,0)');
    context.fillStyle = glow;
    context.fillRect(x - 3.4 * pane, -3.4 * pane, 6.8 * pane, 6.8 * pane);
    context.fillStyle = '#ffd488';
    context.fillRect(x - pane, -pane, 2 * pane, 2 * pane);
    context.strokeStyle = '#2e2736';
    context.lineWidth = 0.0035 * scale;
    context.strokeRect(x - pane, -pane, 2 * pane, 2 * pane);
    context.beginPath();
    context.moveTo(x, -pane);
    context.lineTo(x, pane);
    context.moveTo(x - pane, 0);
    context.lineTo(x + pane, 0);
    context.stroke();
  }
  context.fillStyle = '#2a1d1c';
  context.beginPath();
  context.roundRect(-0.16 * w, -0.25 * h, 0.32 * w, 1.25 * h, [0.16 * w, 0.16 * w, 0, 0]);
  context.fill();
}

function paintTree(context: CanvasRenderingContext2D, parts: readonly GrowthPart[], scale: number): void {
  for (const { round, x, y, halfWidth: w, halfHeight: h } of parts) {
    if (!round) {
      const bark = context.createLinearGradient(x - w, 0, x + w, 0);
      bark.addColorStop(0, '#4b3a34');
      bark.addColorStop(1, '#241b1b');
      context.fillStyle = bark;
      context.beginPath();
      context.moveTo(x - 1.5 * w, y + h);
      context.quadraticCurveTo(x - 0.7 * w, y + 0.5 * h, x - 0.6 * w, y - h);
      context.lineTo(x + 0.6 * w, y - h);
      context.quadraticCurveTo(x + 0.7 * w, y + 0.5 * h, x + 1.5 * w, y + h);
      context.fill();
    }
  }
  const leaf = 0.011 * scale;
  parts.forEach(({ round, x, y, halfWidth: r }, crown) => {
    if (!round) {
      return;
    }
    context.fillStyle = '#1f3a2d';
    context.beginPath();
    context.arc(x, y, 0.95 * r, 0, 2 * Math.PI);
    context.fill();
    for (let k = 0; k < 44; k++) {
      const seed = 44 * crown + k;
      const turn = 2 * Math.PI * scatter(seed, 31);
      const out = r * Math.sqrt(scatter(seed, 32));
      const up = -Math.sin(turn) * (out / r);
      context.fillStyle = `hsl(${150 + 14 * scatter(seed, 33)},${28 + 8 * up}%,${21 + 8 * up + 4 * scatter(seed, 34)}%)`;
      context.beginPath();
      context.arc(
        x + out * Math.cos(turn),
        y + out * Math.sin(turn),
        leaf * (0.6 + 0.6 * scatter(seed, 35)),
        0,
        2 * Math.PI,
      );
      context.fill();
    }
  });
}
