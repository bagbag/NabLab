import { useLayoutEffect } from 'preact/hooks';

import { sameCompositionValue } from '../composition';
import { fitLook, type LookReference } from '../looks';
import { desktopPresetFamilies, scalarShowBaseline, scalarShowLook } from '../model/desktop-preset-catalogue';
import type { WorkspaceView } from '../model/field-workspace';
import type { FieldLookPreview } from '../runtime/field-session';

export function SceneOverview({
  scene,
  view,
  reference,
  visible,
  disabled,
  onPreview,
  onShow,
}: Readonly<{
  scene: Readonly<{ name: string; description: string; tryThis?: string }>;
  view: WorkspaceView;
  reference: LookReference;
  visible: boolean;
  disabled: boolean;
  onPreview: (preview?: FieldLookPreview) => void;
  onShow: (id: string) => void;
}>) {
  const baseline = scalarShowBaseline(view.showPresetId, reference);
  const edited = baseline && !sameCompositionValue(view.look, fitLook(baseline.look, view.subject));

  useLayoutEffect(() => () => onPreview(), [onPreview]);
  useLayoutEffect(() => {
    if (disabled || !visible) {
      onPreview();
    }
  }, [disabled, visible, onPreview]);

  return (
    <section class='main-controls mc-group explorer-scene-overview' aria-label='Scene overview'>
      <h3>{scene.name}</h3>
      <p>{scene.description}</p>
      {scene.tryThis && <p class='explorer-scene-try'>{scene.tryThis}</p>}
      <div
        class='explorer-scene-shows'
        role='group'
        aria-label='Show presets'
        onPointerLeave={() => onPreview()}
      >
        {desktopPresetFamilies.scalar.views.map((choice) => (
          <button
            key={choice.id}
            type='button'
            disabled={disabled}
            aria-pressed={baseline?.id === choice.id && !edited}
            onPointerEnter={() => {
              const preview =
                baseline?.id !== choice.id || edited ? scalarShowLook(choice.id, reference) : undefined;
              onPreview(preview && { views: [view.id], look: preview.look });
            }}
            onClick={() => {
              onPreview();
              onShow(choice.id);
            }}
          >
            {choice.label}
          </button>
        ))}
      </div>
      {baseline && edited && <small>{baseline.label} · edited</small>}
    </section>
  );
}
