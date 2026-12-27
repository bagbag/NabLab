import { expect, test } from 'vite-plus/test';

import { openingView } from '../app/main-controller';
import { createFieldScene } from '../model/field-scenes';
import { machZehnderPoint } from '../model/mach-zehnder-phase-switch';
import {
  createViewTransform,
  measuredViewRaster,
  viewCssToWorld,
  viewWorldToCss,
} from '../model/view-transform';

type SceneId = Parameters<typeof createFieldScene>[0];
/** What the card, the tools and the bar below cover, in CSS pixels, set from the stylesheet. */
/** `bars` is the true height of the bar above and of playback below; a scene tall enough to touch them is not held to it. */
const windows = [
  { width: 1440, height: 900, cover: { left: 273, right: 127, top: 50, bottom: 50 }, bars: [85, 121] },
  { width: 2560, height: 1440, cover: { left: 386, right: 138, top: 60, bottom: 60 }, bars: [96, 132] },
] as const;
const crystal = [
  { x: 0.5 - 5.5 * 0.1875, y: 0.5 },
  { x: 0.5 + 5.5 * 0.1875, y: 0.5 },
];

test.each<[SceneId, readonly { x: number; y: number }[], number]>([
  [
    'grid-optical-ring-drop',
    [
      { x: -0.2, y: 0.125 },
      { x: 1.03, y: 0.875 },
    ],
    0.62,
  ],
  [
    'grid-optical-half-adder',
    [
      { x: 0.15, y: 0.36 },
      { x: 1.8, y: 0.64 },
    ],
    0.68,
  ],
  ['grid-mach-zehnder', [machZehnderPoint(1.5, 4), machZehnderPoint(15.5, 18)], 0.42],
  ['grid-photonic-crystal-pass', crystal, 0.43],
  [
    'grid-whispering-gallery',
    [
      { x: 0.105, y: 0.105 },
      { x: 0.895, y: 0.895 },
    ],
    0.48,
  ],
])('%s fills the window and its working part lies clear of the controls', (id, corners, share) => {
  const { document, workspace } = createFieldScene(id);
  const { camera, frame } = openingView(document, workspace);
  const grid = document.root.children.find((child) => child.kind === 'grid');
  for (const { width, height, cover: assumed, bars } of windows) {
    // The Mach–Zehnder's loose plate, parked lowest, has to be in reach.
    const [top, bottom] = id === 'grid-mach-zehnder' ? bars : [assumed.top, assumed.bottom];
    const cover = { ...assumed, top, bottom };
    const view = createViewTransform(camera, {
      ...measuredViewRaster(width, height, 1, undefined, cover),
      frame,
    });
    const points = corners.map((corner) => viewWorldToCss(view, corner));
    for (const { x, y } of points) {
      expect(x).toBeGreaterThan(cover.left);
      // The half-adder's guides end under the tool rail, as far as 37 px past its clear edge; the exits are
      // named before it (below).
      expect(x).toBeLessThan(width - cover.right + (id === 'grid-optical-half-adder' ? 37 : 0));
      expect(y).toBeGreaterThan(cover.top);
      expect(y).toBeLessThan(height - cover.bottom);
    }
    // A callout outside the clear part is not drawn at all.
    for (const { anchor } of document.callouts ?? []) {
      if (anchor.kind === 'world') {
        const { x, y } = viewWorldToCss(view, anchor.point);
        expect(x).toBeGreaterThan(cover.left);
        expect(x).toBeLessThan(width - cover.right);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(height);
      }
    }
    expect((points[1].x - points[0].x) / width).toBeGreaterThan(share);
    if (grid?.kind === 'grid') {
      const low = viewCssToWorld(view, { x: 0, y: 0 }),
        high = viewCssToWorld(view, { x: width, y: height }),
        { extent } = grid.grid;
      expect(low.x).toBeGreaterThan(grid.frame.x - extent.width / 2);
      expect(high.x).toBeLessThan(grid.frame.x + extent.width / 2);
      expect(low.y).toBeGreaterThan(grid.frame.y - extent.height / 2);
      expect(high.y).toBeLessThan(grid.frame.y + extent.height / 2);
    }
  }
});
