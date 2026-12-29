import { expect, test } from 'vite-plus/test';

import { createFieldScene } from '../../model/field-scenes';
import { withPlaying } from '../../model/field-workspace';
import { opticalHalfAdderCalibration } from '../../model/optical-half-adder';
import { FieldSession } from '../../runtime/field-session';
import { textureCanvas } from './canvas';

test('local grid restart invalidates a settled detector frame before the replacement draw', async () => {
  const canvas = textureCanvas(128, 128);
  const session = new FieldSession(canvas);
  try {
    await session.ready;
    const scene = createFieldScene('grid-optical-half-adder');
    await session.replace(scene.document, withPlaying(scene.workspace, false));
    let settled;
    for (let i = 0; i < 55; i++) {
      settled = await session.advance(0.24);
    }
    const prior = (await session.draw())?.views[0]?.opticalHalfAdder;
    expect(prior).toMatchObject({
      status: 'ready',
      bits: [true, false],
      basis: settled?.opticalHalfAdderBasis,
    });

    const restart = await session.gridInput(opticalHalfAdderCalibration.gridId, { restart: true });
    expect(restart.time).toBe(settled?.time);
    expect(restart.generation.document).toBe(settled?.generation.document);
    expect(restart.opticalHalfAdderBasis).not.toBe(prior?.basis);

    const current = (await session.draw())?.views[0]?.opticalHalfAdder;
    expect(current).toMatchObject({ status: 'propagating', basis: restart.opticalHalfAdderBasis });
    expect(current?.bits).toBeUndefined();
  } finally {
    session.dispose();
  }
}, 30_000);
