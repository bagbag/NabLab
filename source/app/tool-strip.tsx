import type { ComponentChildren } from 'preact';

import type { MainWorkspace } from '../model/field-workspace';
import { viewZoomRange } from '../model/view-transform';
import { button, check, Numeric } from './control-fields';
import { toolShortcuts } from './explorer-hotkeys';
import type { MainControlIntent, MainControlsCallback } from './main-controls';

export type ToolStripProps = Readonly<{
  workspace: MainWorkspace;
  onIntent: MainControlsCallback;
  busy?: boolean;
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
  touch: 'Touch',
};
const shortToolNames: Partial<Record<MainWorkspace['tool'], string>> = {
  point: 'Point',
  line: 'Line',
  'ribbon-point': 'Rib. pt',
  'ribbon-line': 'Rib. ln',
};

const toolKey = (tool: MainWorkspace['tool']) =>
  Object.entries(toolShortcuts)
    .find(([, candidate]) => candidate === tool)![0]
    .toUpperCase();

export function ToolStrip({
  workspace: w,
  onIntent: emit,
  busy = false,
  toolAvailability,
  toolFix,
  children,
}: ToolStripProps) {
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
                data-short={shortToolNames[tool]}
                aria-keyshortcuts={toolKey(tool)}
                // The badge is generated content, which would otherwise become part of the name.
                aria-label={reason ? `${toolLabels[tool]}: ${fix?.label ?? reason}` : toolLabels[tool]}
                title={
                  fix
                    ? `${fix.label}, then use ${toolLabels[tool]}`
                    : reason || `${toolLabels[tool]} (${toolKey(tool)})`
                }
              >
                <span>{toolLabels[tool]}</span>
              </button>
            );
          })}
        </div>
        {children}
      </div>
    </section>
  );
}

export function ToolOptions({
  workspace: w,
  onIntent: emit,
  busy,
}: Pick<ToolStripProps, 'workspace' | 'onIntent' | 'busy'>) {
  if (w.tool === 'touch') {
    return (
      <div class='main-controls mc-edit-row' aria-label='Touch tools'>
        <strong>Drop</strong>
        <span>Click an eligible view or focus it and press Enter.</span>
      </div>
    );
  }
  if (w.tool !== 'edit') {
    return null;
  }
  return (
    <div class='main-controls mc-edit-row' aria-label='Edit tools'>
      {check('Edit handles', w.editHandles, (value) => emit({ kind: 'edit-handles', value }), busy)}
      {w.experiments.active === 'painted' && (
        <Numeric
          label='Brush value'
          value={w.modes.painted.brushValue}
          disabled={busy}
          change={(value) => emit({ kind: 'brush', value })}
        />
      )}
    </div>
  );
}

export function ZoomControls({
  workspace: w,
  onIntent: emit,
  busy,
}: Pick<ToolStripProps, 'workspace' | 'onIntent' | 'busy'>) {
  return (
    <div class='main-controls mc-buttons explorer-zoom' role='group' aria-label='View zoom'>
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
  );
}
