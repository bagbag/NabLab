import type { ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';

import { loopRange, speedRange, type MainWorkspace } from '../model/field-workspace';
import { formatSampleValue } from '../visuals';
import { ContextPopover } from './context-popover';
import { Numeric } from './control-fields';
import { Icon, type IconName } from './icon';
import type { MainControlsCallback } from './main-controls';

const loopPicks = [0, 5, 10, 30, 60] as const;
const speedPicks = [
  [0.0625, '1/16×'],
  [0.125, '⅛×'],
  [0.25, '¼×'],
  [0.5, '½×'],
  [1, '1×'],
  [2, '2×'],
] as const;

type PlaybackProps = Readonly<{
  workspace: MainWorkspace;
  busy: boolean;
  onIntent: MainControlsCallback;
}>;
/** One end of the history: what it would change, and whether there is anything. */
type HistoryStep = Readonly<{ available: boolean; label?: string; run: () => void }>;

export function Transport({
  workspace,
  busy,
  undo,
  redo,
  onIntent: emit,
}: PlaybackProps & Readonly<{ undo: HistoryStep; redo: HistoryStep }>) {
  const { playing } = workspace.playback;
  const round = (
    icon: IconName,
    label: string,
    title: string,
    run: () => void,
    options: Readonly<{ disabled?: boolean; keys?: string; name?: string }> = {},
  ) => (
    <button
      type='button'
      disabled={options.disabled ?? busy}
      aria-label={options.name ?? label}
      aria-keyshortcuts={options.keys}
      title={title}
      onClick={run}
    >
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
  return (
    <section class='main-controls explorer-transport' aria-label='Playback'>
      {round(
        playing ? 'pause' : 'play',
        playing ? 'Pause' : 'Play',
        playing ? 'Pause (Space)' : 'Play (Space)',
        () => emit({ kind: 'playing', value: !playing }),
        { keys: 'Space' },
      )}
      {round(
        'replay',
        'Replay',
        'Start again at time zero, keeping your changes (Shift+R)',
        () => emit({ kind: 'restart-time' }),
        { keys: 'Shift+R' },
      )}
      {round('undo', 'Undo', undo.label ? `Undo: ${undo.label}` : 'Undo', undo.run, {
        disabled: !undo.available,
        keys: 'Control+Z Meta+Z',
      })}
      {round('redo', 'Redo', redo.label ? `Redo: ${redo.label}` : 'Redo', redo.run, {
        disabled: !redo.available,
        keys: 'Shift+Control+Z Shift+Meta+Z',
      })}
      {round('reset', 'Reset', 'Put the scene back as it was loaded', () => emit({ kind: 'reset' }), {
        name: 'Reset scene',
      })}
    </section>
  );
}

/** The clock ticks on every played frame, so it renders apart from the controls. */
function Clock({ time: clock, loop }: { time: ReadonlySignal<number | undefined>; loop: number }) {
  const time = clock.value;
  if (time === undefined) {
    return null;
  }
  return (
    <span class='explorer-clock' title='Scene time'>
      t {formatSampleValue(time)} s
      {loop > 0 && (
        <>
          <small> / {loop} s</small>
          <meter aria-label='Loop progress' min={0} max={loop} value={Math.min(time, loop)} />
        </>
      )}
    </span>
  );
}

/** Frames drawn a second. It counts anew with every frame, so it too renders apart from the controls. */
function FrameRate({ fps }: { fps: ReadonlySignal<number | 'idle' | null> }) {
  const rate = fps.value;
  return (
    <span class='explorer-fps' title='Pictures drawn per second, over the last 2 seconds'>
      {typeof rate === 'number' ? Math.round(rate) : '–'} FPS
    </span>
  );
}

/** Said where time runs slower than asked, as that changes what is seen. */
function SlowMotionNote({ to }: { to: ReadonlySignal<number | null> }) {
  return (
    to.value !== null && (
      <span
        class='explorer-slow-motion'
        role='status'
        title='Drawing this in full speed is too much for this computer'
      >
        Slow motion {to.value}× <small>so the picture stays smooth</small>
      </span>
    )
  );
}

export function PlaybackStrip({
  workspace,
  time,
  fps,
  reachedSpeed: reached,
  slowedTo,
  boost,
  busy,
  tight,
  onIntent: emit,
  children,
}: PlaybackProps &
  Readonly<{
    time: ReadonlySignal<number | undefined>;
    fps: ReadonlySignal<number | 'idle' | null>;
    /** Whole scene seconds per real second while clearly under Speed, else null. */
    reachedSpeed: ReadonlySignal<number | null>;
    slowedTo: ReadonlySignal<number | null>;
    /** The speeds in one list instead of a button each. */
    tight?: boolean;
    boost: {
      speed: number | null;
      press: () => void;
      release: () => void;
      cancel: () => void;
    };
    /** What the picture shows, between the speeds and More. */
    children?: ComponentChildren;
  }>) {
  const { playing, speed, loop = 0 } = workspace.playback;
  const reachedSpeed = reached.value;
  const picked = boost.speed === null && speedPicks.some(([value]) => value === speed);
  return (
    <section class='main-controls explorer-playback' aria-label='Speed and picture'>
      <Clock time={time} loop={loop} />
      <FrameRate fps={fps} />
      <SlowMotionNote to={slowedTo} />
      <div class='explorer-speeds' role='group' aria-label='Speed'>
        <span class='explorer-strip-title' aria-hidden='true'>
          Speed
        </span>
        {tight ? (
          <select
            aria-label='Speed'
            disabled={busy}
            value={picked ? String(speed) : ''}
            onChange={(event) => emit({ kind: 'speed', value: Number(event.currentTarget.value) })}
          >
            {!picked && (
              <option value='' disabled>
                …
              </option>
            )}
            {speedPicks.map(([value, label]) => (
              <option key={value} value={String(value)}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          speedPicks.map(([value, label]) => (
            <button
              type='button'
              key={value}
              disabled={busy}
              aria-label={`Speed ${value}×`}
              aria-pressed={boost.speed === null && speed === value}
              onClick={() => emit({ kind: 'speed', value })}
            >
              {label}
            </button>
          ))
        )}
        {!picked && (
          <span class='explorer-speed-now' role='status'>
            {boost.speed === null ? `${speed}×` : `${boost.speed}× boost`}
          </span>
        )}
        {boost.speed === null && reachedSpeed !== null && slowedTo.value === null && (
          <small>(reaching {reachedSpeed}×)</small>
        )}
      </div>
      {children}
      <ContextPopover label='More playback' tool={workspace.tool} anchor='More' mountOnOpen>
        <div class='explorer-more-playback'>
          <Numeric
            label='Speed'
            note='×'
            value={boost.speed ?? speed}
            baseline={boost.speed === null ? 1 : undefined}
            min={speedRange.min}
            max={speedRange.max}
            disabled={busy}
            change={(value) => emit({ kind: 'speed', value })}
          />
          <div class='mc-buttons'>
            <button
              type='button'
              aria-keyshortcuts='Shift+Space'
              title='Step once while paused (Shift+Space)'
              disabled={busy || playing}
              onClick={() => emit({ kind: 'step' })}
            >
              Step
            </button>
            <button
              type='button'
              disabled={busy}
              aria-keyshortcuts='B'
              aria-pressed={boost.speed !== null}
              title='Tap for a burst. Hold to boost until release (B).'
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
              Fast-forward
            </button>
          </div>
          <div class='explorer-loop' role='group' aria-label='Loop in seconds'>
            <Numeric
              label='Loop'
              note='s'
              value={loop}
              min={loopRange.min}
              max={loopRange.max}
              disabled={busy}
              change={(value) => emit({ kind: 'loop', value })}
            />
            <div class='mc-buttons'>
              {loopPicks.map((seconds) => (
                <button
                  type='button'
                  key={seconds}
                  disabled={busy}
                  aria-label={seconds === 0 ? 'Loop off' : `Loop ${seconds} s`}
                  aria-pressed={loop === seconds}
                  onClick={() => emit({ kind: 'loop', value: seconds })}
                >
                  {seconds === 0 ? 'Off' : `${seconds} s`}
                </button>
              ))}
            </div>
          </div>
        </div>
      </ContextPopover>
    </section>
  );
}
