import type { ComponentChildren } from 'preact';

import { loopRange, type MainWorkspace, speedRange } from '../model/field-workspace';
import { viewZoomRange } from '../model/view-transform';
import { button, check, Numeric } from './control-fields';
import { toolShortcuts } from './explorer-hotkeys';
import type { MainControlIntent, MainControlsCallback } from './main-controls';

export type ToolStripProps = Readonly<{
  workspace: MainWorkspace;
  onIntent: MainControlsCallback;
  busy?: boolean;
  /** Scene seconds taken per real second when clearly under Speed, whatever the cause. */
  reachedSpeed?: number | null;
  /** The Speed a fast-forward boost is driving the control to; shown instead of the workspace's. */
  boostSpeed?: number | null;
  toolAvailability?: (tool: MainWorkspace['tool']) => string | null;
  /** A greyed tool's one-click fix: its intents run, then the tool is picked. */
  toolFix?: (
    tool: MainWorkspace['tool'],
  ) => Readonly<{ label: string; intents: readonly MainControlIntent[] }> | null;
  /** The history group, rendered last in the strip. */
  children?: ComponentChildren;
}>;

export const toolLabels: Readonly<Record<MainWorkspace['tool'], string>> = {
  pan: 'Pan',
  edit: 'Edit',
  inspect: 'Inspect',
  point: 'Point probe',
  line: 'Line probe',
  'ribbon-point': 'Ribbon point',
  'ribbon-line': 'Ribbon line',
  ripple: 'Ripple',
};
const toolKey = (tool: MainWorkspace['tool']) =>
  Object.entries(toolShortcuts)
    .find(([, candidate]) => candidate === tool)![0]
    .toUpperCase();

/** Seconds a Loop quick pick sets; 0 turns Loop off. */
const loopPicks = [0, 5, 10, 30, 60] as const;
/** The one pill over the stage: tools, transport, view and history; edit-only settings sit under it. */
export function ToolStrip({
  workspace: w,
  onIntent: emit,
  busy = false,
  reachedSpeed = null,
  boostSpeed = null,
  toolAvailability,
  toolFix,
  children,
}: ToolStripProps) {
  const mode = w.experiments.active;
  return (
    <section class='main-controls mc-strip' aria-label='Explorer controls'>
      <div class='mc-strip-bar'>
        <div class='mc-buttons' role='group' aria-label='Interaction'>
          {(Object.keys(toolLabels) as MainWorkspace['tool'][]).map((tool) => {
            const reason = toolAvailability?.(tool) ?? null;
            const fix = reason === null ? null : (toolFix?.(tool) ?? null);
            return (
              <button
                type='button'
                key={tool}
                disabled={busy || (reason !== null && !fix)}
                class={fix ? 'mc-fixable' : undefined}
                onClick={() => {
                  fix?.intents.forEach(emit);
                  emit({ kind: 'tool', tool });
                }}
                aria-pressed={w.tool === tool}
                data-key={toolKey(tool)}
                aria-keyshortcuts={toolKey(tool)}
                // The badge is generated content, which would otherwise become part of the name.
                aria-label={reason ? `${toolLabels[tool]}: ${fix?.label ?? reason}` : toolLabels[tool]}
                title={fix ? `${fix.label}, then use ${toolLabels[tool]}` : reason || undefined}
              >
                {toolLabels[tool]}
              </button>
            );
          })}
        </div>
        <div class='mc-buttons' role='group' aria-label='Playback'>
          <button
            type='button'
            disabled={busy || mode === 'painted'}
            onClick={() => emit({ kind: 'playing', value: !w.playback.playing })}
            data-key='Space'
            aria-label={w.playback.playing ? 'Pause' : 'Play'}
            aria-keyshortcuts='Space'
          >
            {w.playback.playing ? 'Pause' : 'Play'}
          </button>
          {button('Step', () => emit({ kind: 'step' }), busy || mode === 'painted' || w.playback.playing)}
          {button(
            mode === 'painted' ? 'Reset pattern' : 'Reset scene',
            () => emit({ kind: 'reset', mode }),
            busy,
          )}
          {button('Restart time', () => emit({ kind: 'restart-time' }), busy || mode === 'painted')}
          <Numeric
            label='Speed'
            value={boostSpeed ?? w.playback.speed}
            min={speedRange.min}
            max={speedRange.max}
            note={reachedSpeed === null ? undefined : `(reaching ${Math.round(reachedSpeed)}×)`}
            disabled={busy || mode === 'painted'}
            change={(value) => emit({ kind: 'speed', value })}
          />
          <Numeric
            label='Loop (s)'
            value={w.playback.loop ?? 0}
            min={loopRange.min}
            max={loopRange.max}
            disabled={busy || mode === 'painted'}
            change={(value) => emit({ kind: 'loop', value })}
          />
          <div class='mc-buttons' role='group' aria-label='Loop quick picks'>
            {loopPicks.map((seconds) => (
              <button
                type='button'
                key={seconds}
                disabled={busy || mode === 'painted'}
                aria-pressed={(w.playback.loop ?? 0) === seconds}
                onClick={() => emit({ kind: 'loop', value: seconds })}
              >
                {seconds === 0 ? 'Loop off' : `${seconds} s`}
              </button>
            ))}
          </div>
        </div>
        <div class='mc-buttons' role='group' aria-label='View'>
          <Numeric
            label='Zoom'
            value={w.camera.zoom}
            min={viewZoomRange.min}
            max={viewZoomRange.max}
            disabled={busy}
            change={(value) => emit({ kind: 'zoom', value })}
          />
          {button('Fit view', () => emit({ kind: 'fit-camera' }), busy)}
        </div>
        {children}
      </div>
      {w.tool === 'edit' && (
        <div class='mc-edit-row' aria-label='Edit tools'>
          {check('Edit handles', w.editHandles, (value) => emit({ kind: 'edit-handles', value }), busy)}
          {mode === 'painted' && (
            <Numeric
              label='Brush value'
              value={w.modes.painted.brushValue}
              disabled={busy}
              change={(value) => emit({ kind: 'brush', value })}
            />
          )}
        </div>
      )}
    </section>
  );
}
