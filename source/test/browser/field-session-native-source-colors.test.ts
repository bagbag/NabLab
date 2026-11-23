import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { sourceColorMixModes } from '../../colors';
import { createLook } from '../../looks';
import { withAddedView, withViewLook, withViewLookChanges } from '../../model/field-workspace';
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

test('native default scene Source colors renders all mixes on two views', async () => {
  const session = new FieldSession(canvas());
  sessions.push(session);
  await session.ready;
  const initial = initialMainRecipe(),
    first = await session.replace(initial.document, initial.workspace, false);
  expect((await session.draw())?.drawErrors).toEqual([]);

  const added = withAddedView(initial.workspace, 0)!;
  await session.attachView(added.id, canvas());
  const baseWorkspace = withViewLook(
    added.workspace,
    [0, added.id],
    createLook('source-colors'),
    'source-colors',
  );
  const enabled = await session.setWorkspace(baseWorkspace);
  expect(enabled.generation).toEqual(first.generation);
  expect((await session.draw())?.drawErrors).toEqual([]);

  for (const mixMode of sourceColorMixModes) {
    const result = await session.setWorkspace(
      withViewLookChanges(baseWorkspace, [0, added.id], { layers: { field: { mixMode } } }),
    );
    expect(result.generation).toEqual(first.generation);
    expect((await session.draw())?.drawErrors).toEqual([]);
  }
});
