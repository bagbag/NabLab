import { signal } from '@preact/signals';

import { FieldSession } from '../runtime/field-session';
import { initialMainRecipe } from './main-controller';
import { paintCapturedPresentation } from './scene-capture-artwork';

function createSceneThumbnailRenderer() {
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

/** One capture queue and one image cache for the drawer and Scene Browser. */
export function createSceneThumbnailCache() {
  const images = signal<ReadonlyMap<string, string>>(new Map());
  const pending = new Map<string, Promise<void>>();
  let queue = Promise.resolve();
  let renderer: ReturnType<typeof createSceneThumbnailRenderer> | undefined;
  let warm = false;
  let disposed = false;
  const releaseIdle = () => {
    if (!warm && pending.size === 0) {
      renderer?.dispose();
      renderer = undefined;
    }
  };
  return {
    images,
    capture(id: string) {
      if (disposed || images.peek().has(id)) {
        return Promise.resolve();
      }
      const existing = pending.get(id);
      if (existing) {
        return existing;
      }
      const result = queue
        .then(async () => {
          if (disposed) {
            return;
          }
          renderer ??= createSceneThumbnailRenderer();
          const url = await renderer.capture(id);
          if (!disposed && url) {
            images.value = new Map(images.peek()).set(id, url);
          }
        })
        .catch(() => {
          // A missing still leaves the scene available to browse and open.
          renderer?.dispose();
          renderer = undefined;
        })
        .finally(() => {
          pending.delete(id);
          releaseIdle();
        });
      pending.set(id, result);
      queue = result;
      return result;
    },
    keepWarm(enabled: boolean) {
      warm = enabled;
      releaseIdle();
    },
    dispose() {
      disposed = true;
      renderer?.dispose();
      renderer = undefined;
    },
  };
}
