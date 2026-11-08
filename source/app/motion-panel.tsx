import { compositionMotionModes, type CompositionMotion } from '../composition';
import { motionSettingBounds, type MotionMode } from '../field';
import { group, Numeric, option, select } from './control-fields';
import { panelModel, type FieldLookPanelProps, type MainControlsCallback } from './main-controls';

function MotionControls({
  object,
  motion,
  emit,
  disabled,
}: {
  object: string;
  motion: CompositionMotion;
  emit: MainControlsCallback;
  disabled: boolean;
}) {
  const relevant: readonly string[] =
    motion.mode === 'attract'
      ? ['cohesion', 'spacing', 'activity']
      : motion.mode === 'vortex'
        ? ['swirl', 'vortexRadius']
        : motion.mode === 'wander'
          ? ['wanderSpeed', 'wanderTurning', 'wanderRadius']
          : ['flow', 'turbulent'].includes(motion.mode)
            ? ['flowScale', 'flowChange', 'flowStrength', 'flowInertia']
            : [];
  return (
    <div class='mc-motion'>
      {select(
        'Field member motion',
        motion.mode,
        (mode) =>
          emit({
            kind: 'member-motion',
            object,
            motion: { ...motion, mode: mode as MotionMode | 'inherit' },
          }),
        [option('inherit', 'Inherit'), ...compositionMotionModes.map((mode) => option(mode, mode))],
        disabled,
      )}
      {motion.settings && (
        <div class='mc-parameter-row'>
          {motionSettingBounds
            .filter(([key]) => relevant.includes(key))
            .map(([key, min, max]) => (
              <Numeric
                key={key}
                label={key.replace(/([A-Z])/g, ' $1')}
                value={motion.settings![key]}
                min={min}
                max={max}
                disabled={disabled}
                change={(value) =>
                  emit({
                    kind: 'member-motion',
                    object,
                    motion: { ...motion, settings: { ...motion.settings!, [key]: value } },
                  })
                }
              />
            ))}
        </div>
      )}
    </div>
  );
}

/** Motion tab: how the members of the combined scene move. Engine-backed motion controls join it here. */
export function MotionPanel(
  props: FieldLookPanelProps & {
    /** Bracket a visit to one control: everything typed or picked there is one Undo step. */
    beginGesture: () => void;
    endGesture: () => void;
  },
) {
  const { workspace: w, onIntent: emit, aggregate, beginGesture, endGesture } = props;
  const m = panelModel(props);
  const scalarAggregate = w.experiments.scalarAggregate;
  return (
    <section
      class='main-controls mc-panel'
      aria-label='Motion settings'
      key={`motion:${m.draftContext}`}
      onFocusIn={beginGesture}
      onFocusOut={endGesture}
    >
      {m.mode === 'living' && aggregate && scalarAggregate !== null ? (
        group(
          'Members',
          'members',
          <MotionControls
            object={scalarAggregate}
            motion={aggregate.memberMotion}
            emit={emit}
            disabled={m.busy}
          />,
        )
      ) : (
        <p class='mc-explanation'>This scene has no member motion to set.</p>
      )}
    </section>
  );
}
