import type { ViewTransform } from '../model/view-transform';

/** The glass that holds two liquids, and the room behind it; the liquids are the field (field-art-liquids.wgsl). */
export type LiquidsSkin = Readonly<{
  id: string;
  kind: 'jar' | 'lamp';
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
  rotation: number;
}>;

export function paintLiquids(
  context: CanvasRenderingContext2D,
  liquids: LiquidsSkin,
  view: ViewTransform,
): void {
  const { cssWidth, cssHeight } = view.raster;
  const { halfWidth: hw, halfHeight: hh, kind } = liquids;
  const unit = 2 * hh;
  const reach = 2 * (cssWidth + cssHeight);
  const glass = 0.022 * unit;
  const corner = 0.055 * unit;
  type Stops = readonly (readonly [number, string])[];
  const fade = (x0: number, y0: number, x1: number, y1: number, stops: Stops) => {
    const gradient = context.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([at, color]) => gradient.addColorStop(at, color));
    return gradient;
  };
  const glow = (x: number, y: number, radius: number, stops: Stops) => {
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    stops.forEach(([at, color]) => gradient.addColorStop(at, color));
    return gradient;
  };
  const rect = (
    fill: string | CanvasGradient,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number | number[] = 0,
  ) => {
    context.fillStyle = fill;
    context.beginPath();
    context.roundRect(x, y, w, h, r);
    context.fill();
  };

  context.save();
  context.translate(liquids.x, liquids.y);
  context.rotate(liquids.rotation);
  // The room, everywhere but in the liquid.
  context.save();
  context.beginPath();
  context.rect(-reach, -reach, 2 * reach, 2 * reach);
  context.roundRect(-hw + 1, -hh + 1, 2 * hw - 2, unit - 2, corner);
  context.clip('evenodd');
  if (kind === 'jar') {
    paintKitchen();
  } else {
    paintNight();
  }
  context.restore();
  paintGlass();
  if (kind === 'jar') {
    paintLid();
  } else {
    paintMetal();
  }
  context.restore();

  function paintKitchen() {
    rect(
      fade(0, -hh, 0, hh, [
        [0, '#ccd9dc'],
        [1, '#ecede8'],
      ]),
      -reach,
      -reach,
      2 * reach,
      2 * reach,
    );
    const top = hh + glass;
    rect('#b98d63', -reach, top - 0.05 * unit, 2 * reach, reach);
    rect(
      fade(0, top - 0.05 * unit, 0, top + 0.3 * unit, [
        [0, '#d9b48a'],
        [0.35, '#c79c70'],
        [1, '#a97c53'],
      ]),
      -reach,
      top - 0.05 * unit,
      2 * reach,
      reach,
    );
    // The jar's shadow, with the light the oil and water let through.
    context.save();
    context.translate(0.09 * unit, top + 0.012 * unit);
    context.scale(1, 0.055);
    context.fillStyle = glow(0, 0, hw * 1.12, [
      [0, 'rgba(94,58,24,.55)'],
      [0.82, 'rgba(94,58,24,.42)'],
      [1, 'rgba(94,58,24,0)'],
    ]);
    context.beginPath();
    context.arc(0, 0, hw * 1.12, 0, 2 * Math.PI);
    context.fill();
    context.restore();
  }

  function paintNight() {
    rect(
      fade(0, -hh, 0, hh, [
        [0, '#120d1b'],
        [1, '#1d1220'],
      ]),
      -reach,
      -reach,
      2 * reach,
      2 * reach,
    );
    // The lamp lights the wall behind it.
    context.save();
    context.scale(1.35, 1);
    context.fillStyle = glow(0, 0.25 * unit, 1.05 * unit, [
      [0, 'rgba(255,104,48,.42)'],
      [0.5, 'rgba(200,52,60,.2)'],
      [1, 'rgba(120,30,80,0)'],
    ]);
    context.fillRect(-reach, -reach, 2 * reach, 2 * reach);
    context.restore();
    const top = hh + 0.07 * unit;
    rect(
      fade(0, top, 0, top + 0.2 * unit, [
        [0, '#3b2320'],
        [1, '#1a1015'],
      ]),
      -reach,
      top,
      2 * reach,
      reach,
    );
    context.save();
    context.beginPath();
    context.rect(-reach, top, 2 * reach, reach);
    context.clip();
    context.translate(0, top);
    context.scale(1, 0.12);
    context.fillStyle = glow(0, 0, hw * 1.7, [
      [0, 'rgba(255,120,60,.4)'],
      [1, 'rgba(255,90,60,0)'],
    ]);
    context.beginPath();
    context.arc(0, 0, hw * 1.7, 0, 2 * Math.PI);
    context.fill();
    context.restore();
  }

  function paintGlass() {
    const day = kind === 'jar';
    // The wall of the glass, seen edge on: light at both faces, darker between.
    context.lineWidth = glass;
    context.strokeStyle = fade(
      -hw,
      0,
      hw,
      0,
      day
        ? [
            [0, 'rgba(232,247,249,.92)'],
            [0.03, 'rgba(150,186,194,.75)'],
            [0.5, 'rgba(190,214,218,.8)'],
            [0.97, 'rgba(140,178,187,.75)'],
            [1, 'rgba(224,241,244,.92)'],
          ]
        : [
            [0, 'rgba(255,170,130,.5)'],
            [0.03, 'rgba(110,44,58,.65)'],
            [0.97, 'rgba(110,44,58,.65)'],
            [1, 'rgba(255,170,130,.5)'],
          ],
    );
    context.beginPath();
    context.roundRect(-hw - glass / 2, -hh - glass / 2, 2 * hw + glass, unit + glass, corner + glass / 2);
    context.stroke();
    context.lineWidth = Math.max(1, 0.003 * unit);
    context.strokeStyle = day ? 'rgba(255,255,255,.75)' : 'rgba(255,196,160,.4)';
    context.beginPath();
    context.roundRect(-hw - glass, -hh - glass, 2 * (hw + glass), unit + 2 * glass, corner + glass);
    context.stroke();
    context.strokeStyle = day ? 'rgba(84,122,132,.4)' : 'rgba(30,6,20,.55)';
    context.beginPath();
    context.roundRect(-hw, -hh, 2 * hw, unit, corner);
    context.stroke();
    // A window's reflection down the left side, a fainter one at the right.
    const shine = day ? 1 : 0.42;
    for (const [x, w, strength] of [
      [-hw + 0.055 * unit, 0.05 * unit, 0.36],
      [-hw + 0.12 * unit, 0.014 * unit, 0.26],
      [hw - 0.075 * unit, 0.02 * unit, 0.22],
    ] as const) {
      const a = strength * shine;
      rect(
        fade(0, -0.4 * unit, 0, 0.36 * unit, [
          [0, `rgba(255,255,255,${a})`],
          [0.6, `rgba(255,255,255,${0.55 * a})`],
          [1, 'rgba(255,255,255,0)'],
        ]),
        x,
        -0.4 * unit,
        w,
        0.76 * unit,
        w / 2,
      );
    }
  }

  function paintLid() {
    const y = -hh - glass;
    const w = 2 * hw - 0.1 * unit;
    // A cork stopper in a glass collar.
    rect(
      fade(-w / 2, 0, w / 2, 0, [
        [0, '#b98a5b'],
        [0.12, '#dcb485'],
        [0.6, '#cda071'],
        [1, '#966b43'],
      ]),
      -w / 2,
      y - 0.075 * unit,
      w,
      0.085 * unit,
      [0.018 * unit, 0.018 * unit, 0, 0],
    );
    context.fillStyle = 'rgba(112,73,40,.45)';
    for (let k = 0; k < 90; k++) {
      const at = Math.sin(k * 127.1) * 43758.5453;
      const down = Math.sin(k * 311.7) * 24634.6345;
      context.beginPath();
      context.ellipse(
        (at - Math.floor(at) - 0.5) * 0.97 * w,
        y - (0.008 + 0.06 * (down - Math.floor(down))) * unit,
        (0.002 + 0.004 * ((k * 7) % 5) * 0.25) * unit,
        0.0018 * unit,
        0,
        0,
        2 * Math.PI,
      );
      context.fill();
    }
    rect('rgba(255,240,215,.45)', -w / 2 + 0.02 * unit, y - 0.072 * unit, w - 0.04 * unit, 0.006 * unit);
    rect(
      fade(0, y - 0.012 * unit, 0, y + glass, [
        [0, 'rgba(244,252,253,.95)'],
        [0.5, 'rgba(160,194,202,.9)'],
        [1, 'rgba(218,236,240,.9)'],
      ]),
      -hw + 0.02 * unit,
      y - 0.012 * unit,
      2 * hw - 0.04 * unit,
      0.026 * unit,
      0.012 * unit,
    );
  }

  function paintMetal() {
    const steel: Stops = [
      [0, '#4c3a42'],
      [0.08, '#c9a79a'],
      [0.2, '#7d5f60'],
      [0.52, '#e2c1ae'],
      [0.8, '#6d5155'],
      [0.94, '#a98479'],
      [1, '#3c2d35'],
    ];
    const plate = (y: number, h: number, top: number, bottom: number) => {
      context.fillStyle = fade(-Math.max(top, bottom), 0, Math.max(top, bottom), 0, steel);
      context.beginPath();
      context.moveTo(-top, y);
      context.lineTo(top, y);
      context.lineTo(bottom, y + h);
      context.lineTo(-bottom, y + h);
      context.fill();
    };
    plate(-hh - 0.09 * unit, 0.09 * unit, 0.92 * hw, hw + glass);
    rect('rgba(255,226,206,.35)', -0.92 * hw, -hh - 0.09 * unit, 1.84 * hw, 0.005 * unit);
    plate(hh, 0.07 * unit, hw + glass, hw + 0.05 * unit);
    // The bulb's light spills over the base's upper edge.
    rect(
      fade(-hw, 0, hw, 0, [
        [0, 'rgba(255,150,70,.15)'],
        [0.5, 'rgba(255,214,140,.95)'],
        [1, 'rgba(255,150,70,.15)'],
      ]),
      -hw,
      hh,
      2 * hw,
      0.008 * unit,
    );
    rect('rgba(20,8,16,.35)', -hw - 0.05 * unit, hh + 0.062 * unit, 2 * hw + 0.1 * unit, 0.008 * unit);
  }
}
