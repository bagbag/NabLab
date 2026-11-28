import { loopRange, speedRange, type MainWorkspace } from '../model/field-workspace';
import { formatSampleValue } from '../visuals';
import { Numeric } from './control-fields';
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
  const progress = time !== undefined && loop > 0 ? Math.min(time, loop) : undefined;
  return (
    <section class='main-controls explorer-playback' aria-label='Playback'>
      <div class='explorer-transport-controls'>
        <div class='explorer-transport-actions'>
          <button
            type='button'
            disabled={busy}
            aria-label={mode === 'painted' ? 'Reset pattern' : 'Reset scene'}
            data-clock-icon='⏮'
            title={mode === 'painted' ? 'Restore the starting pattern' : 'Restore the scene as loaded'}
            onClick={() => emit({ kind: 'reset', mode })}
          >
            <span>{mode === 'painted' ? 'Reset pattern' : 'Reset scene'}</span>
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
              note={
                boost.speed === null && reachedSpeed !== null
                  ? `(reaching ${Math.round(reachedSpeed)}×)`
                  : undefined
              }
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
      {time !== undefined && (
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
      )}
    </section>
  );
}
