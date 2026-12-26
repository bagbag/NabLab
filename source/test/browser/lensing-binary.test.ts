import { afterEach, expect, test } from 'vite-plus/test';

import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { viewQuantities } from '../../model/field-workspace';
import { FieldSession } from '../../runtime/field-session';

const gridId = 'grid-lensing-binary-grid';
const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

function freezeBinary(document: FieldDocument): FieldDocument {
  const freeze = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind !== 'group') {
      return node.id === 'primary' || node.id === 'companion'
        ? { ...node, initialVelocity: { x: 0, y: 0 }, motion: { mode: 'still' } }
        : node;
    }
    return {
      ...node,
      children: node.children.map(freeze),
      ...(node.id === 'lens-binary-index' && { memberMotion: { mode: 'still' as const } }),
    };
  };
  return { ...document, root: freeze(document.root) as FieldDocument['root'] };
}

function downstreamPoints() {
  return Array.from({ length: 15 }, (_, row) =>
    Array.from(
      { length: 18 },
      (_, column) => [0.66 + (column / 17) * 0.28, 0.32 + (row / 14) * 0.36] as const,
    ),
  ).flat();
}

async function observeDownstream(
  session: FieldSession,
  commit: Awaited<ReturnType<FieldSession['replace']>>,
) {
  const descriptor = commit.outputs.find(
    ({ descriptor }) => descriptor.ref.object === gridId && descriptor.ref.output === 'density',
  )?.descriptor;
  if (!descriptor) {
    throw Error('Missing native Wave mean-square output');
  }
  const reading = await session.observe(
    {
      kind: 'samples',
      view: 0,
      output: descriptor.ref,
      latticeId: descriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points: downstreamPoints(),
    },
    commit.generation.document,
  );
  if (
    reading.kind !== 'samples' ||
    reading.generation.document !== commit.generation.document ||
    reading.time !== commit.time ||
    reading.samples.length !== downstreamPoints().length ||
    reading.samples.some((sample) => !sample.nativeValid || !sample.components.every(Number.isFinite))
  ) {
    throw Error('The downstream reading was not from the accepted native Wave frame');
  }
  return reading.samples.map(({ components }) => components[0]!);
}

test('the orbiting pair of masses moves the bright bands behind it', async () => {
  const { document, workspace } = createFieldScene('grid-lensing-binary');
  const run = async (root: FieldDocument) => {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const session = new FieldSession(canvas, {});
    sessions.push(session);
    await session.ready;
    let commit = await session.replace(root, {
      ...workspace,
      viewState: {
        ...workspace.viewState,
        views: [
          {
            ...workspace.viewState.views[0],
            ...viewQuantities({ object: gridId, output: 'density' }),
          },
        ],
      },
    });
    const start = commit.poses.primary.frame;
    while (commit.time < 6) {
      commit = await session.advance(0.1);
    }
    const { x, y } = commit.poses.primary.frame;
    return { moved: Math.hypot(x - start.x, y - start.y), values: await observeDownstream(session, commit) };
  };
  const moving = await run(document);
  const still = await run(freezeBinary(document));
  expect(moving.moved).toBeGreaterThan(0.04);
  expect(still.moved).toBe(0);
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const base = mean(still.values);
  console.info(
    'LENSING_BINARY',
    JSON.stringify({ moved: moving.moved, moving: mean(moving.values), still: base }),
  );
  expect(mean(moving.values), 'the waves have arrived behind the pair').toBeGreaterThan(1e-3);
  expect(base).toBeGreaterThan(0);
  expect(Math.abs(mean(moving.values) - base)).toBeGreaterThan(0.05 * base);
  expect(mean(moving.values.map((value, i) => Math.abs(value - still.values[i])))).toBeGreaterThan(
    0.1 * base,
  );
});
