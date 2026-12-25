import type { ReadonlySignal } from '@preact/signals';

import { loopRange, speedRange, type MainWorkspace } from '../model/field-workspace';
import { formatSampleValue } from '../visuals';
import { Numeric } from './control-fields';
import type { MainControlsCallback } from './main-controls';

const loopPicks = [0, 5, 10, 30, 60] as const;

/** The clock ticks on every played frame, so it renders apart from the controls. */
function TimeRuler({ time: clock, loop }: { time: ReadonlySignal<number | undefined>; loop: number }) {
  const time = clock.value;
  if (time === undefined) {
    return null;
  }
  const progress = loop > 0 ? Math.min(time, loop) : undefined;
  return (
    <div class='explorer-time-ruler'>
      <span>t {formatSampleValue(time)} s</span>
      <div class='explorer-time-track'>
        {progress !== undefined && (
          <>
            <meter aria-label='Loop progress' min={0} max={loop} value={progress} />
            <span
              class='explorer-time-progress'
              style={{ width: `${(100 * progress) / loop}%` }}
              aria-hidden='true'
            />
          </>
        )}
      </div>
      {progress !== undefined && <span>loop {loop} s</span>}
    </div>
  );
}

export function PlaybackBar({
  workspace,
  time,
  reachedSpeed: reached,
  boost,
  busy,
  onIntent: emit,
}: {
  workspace: MainWorkspace;
  time: ReadonlySignal<number | undefined>;
  /** Whole scene seconds per real second while clearly under Speed, else null. */
  reachedSpeed: ReadonlySignal<number | null>;
  boost: {
    speed: number | null;
    press: () => void;
    release: () => void;
    cancel: () => void;
  };
  busy: boolean;
  onIntent: MainControlsCallback;
}) {
  const { playing, speed, loop = 0 } = workspace.playback;
  const disabled = busy;
  const reachedSpeed = reached.value;
  return (
    <section class='main-controls explorer-playback' aria-label='Playback'>
      <div class='explorer-transport-controls'>
        <div class='explorer-transport-actions'>
          <button
            type='button'
            disabled={busy}
            aria-label='Reset scene'
            data-clock-icon='⏮'
            title='Restore the scene as loaded'
            onClick={() => emit({ kind: 'reset' })}
          >
            <span>Reset scene</span>
          </button>
          <button
            type='button'
            disabled={disabled}
            aria-label='Restart time'
            aria-keyshortcuts='Shift+R'
            data-clock-icon='↺ t=0'
            title='Restart at time zero, keeping your edits'
            onClick={() => emit({ kind: 'restart-time' })}
          >
            <span>Restart time</span>
          </button>
          <button
            type='button'
            disabled={disabled}
            class='explorer-play-toggle'
            aria-label={playing ? 'Pause' : 'Play'}
            data-clock-icon={playing ? '⏸' : '▶'}
            title={playing ? 'Pause' : 'Play'}
            aria-keyshortcuts='Space'
            onClick={() => emit({ kind: 'playing', value: !playing })}
          >
            <span>{playing ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type='button'
            aria-label='Step'
            aria-keyshortcuts='Shift+Space'
            data-clock-icon='⏵|'
            title='Step once while paused'
            disabled={disabled || playing}
            onClick={() => emit({ kind: 'step' })}
          >
            <span>Step</span>
          </button>
          <div class='explorer-transport-speed'>
            <Numeric
              label='Speed'
              value={boost.speed ?? speed}
              baseline={boost.speed === null ? 1 : undefined}
              min={speedRange.min}
              max={speedRange.max}
              note={boost.speed === null && reachedSpeed !== null ? `(reaching ${reachedSpeed}×)` : undefined}
              disabled={disabled}
              change={(value) => emit({ kind: 'speed', value })}
            />
            <span>{boost.speed === null ? '×' : '× boost'}</span>
          </div>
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
        <div class='explorer-loop' role='group' aria-label='Loop in seconds'>
          <Numeric
            label='Loop'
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
              aria-label={seconds === 0 ? 'Loop off' : `${seconds} s`}
              aria-pressed={loop === seconds}
              onClick={() => emit({ kind: 'loop', value: seconds })}
            >
              {seconds === 0 ? 'Off' : seconds}
            </button>
          ))}
        </div>
      </div>
      <TimeRuler time={time} loop={loop} />
    </section>
  );
}
