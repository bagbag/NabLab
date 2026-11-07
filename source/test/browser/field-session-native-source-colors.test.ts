import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { sourceColorMixModes } from '../../colors';
import { createLook } from '../../looks';
import { FieldSession } from '../../runtime/field-session';

const sessions: FieldSession[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
});

function canvas(): HTMLCanvasElement {
  const value = document.createElement('canvas');
  value.width = 96;
  value.height = 96;
  return value;
}

test('native default scene Source colors renders all mixes on primary and comparison sessions', async () => {
  const session = new FieldSession(canvas());
  sessions.push(session);
  await session.ready;
  const initial = initialMainRecipe(),
    first = await session.replace(initial.document, initial.workspace, false);
  expect((await session.draw())?.drawErrors).toEqual([]);

  await session.attachView('comparison', canvas());
  const living = initial.workspace.modes.living,
    sourceLook = createLook('source-colors'),
    baseWorkspace = {
      ...initial.workspace,
      modes: {
        ...initial.workspace.modes,
        living: { ...living, comparison: living.primary, look: sourceLook },
      },
    };
  const enabled = await session.setWorkspace(baseWorkspace);
  expect(enabled.generation).toEqual(first.generation);
  expect((await session.draw())?.drawErrors).toEqual([]);

  for (const mixMode of sourceColorMixModes) {
    const result = await session.setWorkspace({
      ...baseWorkspace,
      modes: {
        ...baseWorkspace.modes,
        living: { ...baseWorkspace.modes.living, look: { ...sourceLook, mixMode } },
      },
    });
    expect(result.generation).toEqual(first.generation);
    expect((await session.draw())?.drawErrors).toEqual([]);
  }
});
