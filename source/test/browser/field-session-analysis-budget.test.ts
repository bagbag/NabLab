import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { displayDefaults } from '../../display';
import { analysisCellCap } from '../../model/analysis-lattice';
import { withViewSamples } from '../../model/field-workspace';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';

const sessions: FieldSession[] = [],
  canvases: HTMLCanvasElement[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  for (const canvas of canvases.splice(0)) {
    canvas.remove();
  }
});

test('a small analysis budget coarsens the drawn grid, the device caps it, and raising it restores the step', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  document.body.append(canvas);
  canvases.push(canvas);
  const events: FieldSessionEvent[] = [],
    session = new FieldSession(canvas, { onEvent: (event) => events.push(event) });
  sessions.push(session);
  const capabilities = await session.ready;
  expect(capabilities.maxAnalysisCells).toBeGreaterThanOrEqual(displayDefaults.analysisCells);
  const drawn = () =>
    events.flatMap((event) => (event.kind === 'analysis-grid' ? [event.drawnSamples.get(0)] : [])).at(-1);
  const initial = initialMainRecipe(),
    workspace = withViewSamples(initial.workspace, [0], 256);
  session.setDisplay({ ...displayDefaults, analysisCells: 10_000 });
  await session.replace(initial.document, workspace, false);
  expect((await session.draw())?.drawErrors).toEqual([]);
  expect(drawn()).toBeLessThan(256);
  session.setDisplay({ ...displayDefaults, analysisCells: capabilities.maxAnalysisCells * 4 });
  expect((await session.draw())?.drawErrors).toEqual([]);
  expect(drawn()).toBe(256);
});

test('the device requests the adapter buffer limits, so the analysis cap follows them', async () => {
  const adapter = await navigator.gpu.requestAdapter(),
    { maxBufferSize, maxStorageBufferBindingSize } = adapter!.limits,
    canvas = document.createElement('canvas');
  document.body.append(canvas);
  canvases.push(canvas);
  const session = new FieldSession(canvas, { onEvent: () => {} });
  sessions.push(session);
  console.info(
    `adapter limits: maxBufferSize=${maxBufferSize} maxStorageBufferBindingSize=${maxStorageBufferBindingSize}`,
  );
  expect((await session.ready).maxAnalysisCells).toBe(
    analysisCellCap(maxBufferSize, maxStorageBufferBindingSize),
  );
});
