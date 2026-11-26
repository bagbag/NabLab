import { loopRange, speedRange, type MainWorkspace } from '../model/field-workspace';
import { formatSampleValue } from '../visuals';
import { button, Numeric } from './control-fields';
import type { MainControlsCallback } from './main-controls';

const loopPicks = [0, 5, 10, 30, 60] as const;

export function PlaybackBar({
  workspace,
  time,
  reachedSpeed,
  boost,
  busy,
  onIntent: emit,
}: {
  workspace: MainWorkspace;
  time: number | undefined;
  reachedSpeed: number | null;
  boost: {
    speed: number | null;
    press: () => void;
    release: () => void;
    cancel: () => void;
  };
  busy: boolean;
  onIntent: MainControlsCallback;
}) {
  const mode = workspace.experiments.active;
  const { playing, speed, loop = 0 } = workspace.playback;
  const disabled = busy || mode === 'painted';
  return (
    <section class='main-controls explorer-playback' aria-label='Playback'>
      <div class='mc-buttons'>
        <button
          type='button'
          disabled={busy}
          data-clock-icon='↺'
          title={mode === 'painted' ? 'Restore the starting pattern' : 'Restore the scene as loaded'}
          onClick={() => emit({ kind: 'reset', mode })}
        >
          {mode === 'painted' ? 'Reset pattern' : 'Reset scene'}
        </button>
        <button
          type='button'
          disabled={disabled}
          data-clock-icon='⏮'
          title='Restart at time zero, keeping your edits'
          onClick={() => emit({ kind: 'restart-time' })}
        >
          Restart time
        </button>
        <button
          type='button'
          disabled={disabled}
          aria-keyshortcuts='Space'
          onClick={() => emit({ kind: 'playing', value: !playing })}
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        {button('Step', () => emit({ kind: 'step' }), disabled || playing)}
        <Numeric
          label='Speed'
          value={boost.speed ?? speed}
          min={speedRange.min}
          max={speedRange.max}
          note={
            boost.speed !== null
              ? `${boost.speed}× boost`
              : reachedSpeed === null
                ? undefined
                : `(reaching ${Math.round(reachedSpeed)}×)`
          }
          disabled={disabled}
          change={(value) => emit({ kind: 'speed', value })}
        />
        <button
          type='button'
          disabled={disabled}
          aria-label='Fast-forward'
          aria-keyshortcuts='B'
          aria-pressed={boost.speed !== null}
          title='Tap for a burst. Hold to boost until release.'
          onPointerDown={(event) => {
            if (event.button === 0 && event.isPrimary) {
              (event.currentTarget as HTMLButtonElement).setPointerCapture(event.pointerId);
              boost.press();
            }
          }}
          onPointerUp={(event) => {
            if (event.button === 0 && event.isPrimary) {
              boost.release();
            }
          }}
          onPointerCancel={boost.cancel}
          onLostPointerCapture={boost.cancel}
          onClick={(event) => {
            if (event.detail === 0) {
              boost.press();
              boost.release();
            }
          }}
        >
          » B
        </button>
      </div>
      <div class='mc-buttons explorer-loop' role='group' aria-label='Loop'>
        <Numeric
          label='Loop (s)'
          value={loop}
          min={loopRange.min}
          max={loopRange.max}
          disabled={disabled}
          change={(value) => emit({ kind: 'loop', value })}
        />
        {loopPicks.map((seconds) => (
          <button
            type='button'
            key={seconds}
            disabled={disabled}
            aria-pressed={loop === seconds}
            onClick={() => emit({ kind: 'loop', value: seconds })}
          >
            {seconds === 0 ? 'Loop off' : `${seconds} s`}
          </button>
        ))}
      </div>
      {time !== undefined && (
        <div class='explorer-time-ruler'>
          <span>t = {formatSampleValue(time)} s</span>
          {loop > 0 && <meter aria-label='Loop progress' min={0} max={loop} value={Math.min(time, loop)} />}
          {loop > 0 && <span>{loop} s</span>}
        </div>
      )}
    </section>
  );
}
