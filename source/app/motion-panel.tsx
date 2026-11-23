import { useEffect } from 'preact/hooks';

import { compositionMotionModes, type CompositionMotion } from '../composition';
import {
  bzRange,
  isPairLaw,
  motionCollisions,
  motionReleases,
  motionSettingBounds,
  type MotionCollision,
  type MotionMode,
  type MotionRelease,
} from '../field';
import { group, Numeric, option, select } from './control-fields';
import { panelModel, type FieldLookPanelProps } from './main-controls';

/** A motion's mode and the settings that mode uses; the Motion tab and the Sources rows both render it. */
export function MotionControls({
  label,
  motion,
  mixed = false,
  onChange,
  disabled,
}: {
  label: string;
  motion: CompositionMotion;
  /** The selection's motions differ: only the mode shows, as Multiple values, until one is picked. */
  mixed?: boolean;
  onChange: (motion: CompositionMotion) => void;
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
            : isPairLaw(motion.mode)
              ? [
                  'damping',
                  'forceStrength',
                  ...(motion.settings?.collision === 'bounce' ? ['restitution'] : []),
                ]
              : [];
  return (
    <div class='mc-motion'>
      {select(
        label,
        mixed ? '' : motion.mode,
        (mode) => onChange({ ...motion, mode: mode as MotionMode | 'inherit' }),
        [
          ...(mixed
            ? [
                <option key='' value='' disabled>
                  Multiple values
                </option>,
              ]
            : []),
          option('inherit', 'Inherit'),
          ...compositionMotionModes.map((mode) => option(mode, mode)),
        ],
        disabled,
      )}
      {!mixed && motion.settings && isPairLaw(motion.mode) && (
        <div class='mc-parameter-row'>
          {select(
            'Collision',
            motion.settings.collision,
            (collision) =>
              onChange({
                ...motion,
                settings: { ...motion.settings!, collision: collision as MotionCollision },
              }),
            motionCollisions.map((collision) => option(collision, collision)),
            disabled,
          )}
        </div>
      )}
      {!mixed && motion.settings && motion.mode !== 'orbit' && motion.mode !== 'still' && (
        <div class='mc-parameter-row'>
          {select(
            'Release',
            motion.settings.release,
            (release) =>
              onChange({ ...motion, settings: { ...motion.settings!, release: release as MotionRelease } }),
            motionReleases.map((release) => option(release, release)),
            disabled,
          )}
        </div>
      )}
      {!mixed && motion.settings && (
        <div class='mc-parameter-row'>
          {motionSettingBounds
            .filter(([key]) => relevant.includes(key))
            .map(([key, min, max]) => (
              <Numeric
                key={key}
                label={key
                  .replace(/([A-Z])/g, (letter) => ` ${letter.toLowerCase()}`)
                  .replace(/^./, (first) => first.toUpperCase())}
                value={motion.settings![key]}
                min={min}
                max={max}
                disabled={disabled}
                change={(value) => onChange({ ...motion, settings: { ...motion.settings!, [key]: value } })}
              />
            ))}
          {isPairLaw(motion.mode) && (
            <Numeric
              label='Bz'
              value={motion.settings.bz ?? 0}
              min={bzRange.min}
              max={bzRange.max}
              disabled={disabled}
              change={(value) => onChange({ ...motion, settings: { ...motion.settings!, bz: value } })}
            />
          )}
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
  // A focused control that unmounts fires no focusout in Firefox; the gesture must not outlive the panel (fx-02pdg R1).
  useEffect(() => endGesture, []);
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
            label='Field member motion'
            motion={aggregate.memberMotion}
            onChange={(motion) => emit({ kind: 'member-motion', object: scalarAggregate, motion })}
            disabled={m.busy}
          />,
        )
      ) : (
        <p class='mc-explanation'>This scene has no member motion to set.</p>
      )}
    </section>
  );
}
