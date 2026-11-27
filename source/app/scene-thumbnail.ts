import { FieldSession } from '../runtime/field-session';
import { initialMainRecipe } from './main-controller';
import { paintCapturedPresentation } from './scene-capture-artwork';

export function createSceneThumbnailRenderer() {
  const surface = document.createElement('canvas');
  const overlay = document.createElement('canvas');
  const pair = document.createElement('div');
  pair.style.cssText = 'position:fixed;top:0;left:-10000px;pointer-events:none;';
  pair.setAttribute('aria-hidden', 'true');
  for (const canvas of [surface, overlay]) {
    canvas.style.cssText = 'position:absolute;inset:0;width:192px;height:128px;';
    pair.append(canvas);
  }
  document.body.append(pair);
  const session = new FieldSession(surface);
  return {
    async capture(id: string): Promise<string | null> {
      await session.ready;
      const { document: scene, workspace } = initialMainRecipe(id);
      const living = workspace.modes.living;
      const first = living.views[0]!;
      await session.replace(
        scene,
        {
          ...workspace,
          playback: { ...workspace.playback, playing: false },
          modes: { ...workspace.modes, living: { ...living, views: [{ ...first, id: 0 }] } },
        },
        false,
      );
      return (await session.captureNextDraw(overlay, { compose: paintCapturedPresentation }))
        ? overlay.toDataURL()
        : null;
    },
    dispose() {
      session.dispose();
      pair.remove();
    },
  };
}
