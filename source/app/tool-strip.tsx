import type { ComponentChildren } from 'preact';

import type { MainWorkspace } from '../model/field-workspace';
import { viewZoomRange } from '../model/view-transform';
import { check, Numeric } from './control-fields';
import { toolShortcutLabel, toolShortcuts } from './explorer-hotkeys';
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
  paint: 'Paint',
  touch: 'Touch',
  inspect: 'Inspect',
  point: 'Point probe',
  line: 'Line probe',
  loop: 'Loop probe',
  'ribbon-point': 'Ribbon point',
  'ribbon-line': 'Ribbon line',
};
const shortToolNames: Partial<Record<MainWorkspace['tool'], string>> = {
  point: 'Probe',
  line: 'L',
  loop: 'Loop',
  'ribbon-point': 'Ribbon',
  'ribbon-line': 'N',
};

const toolKey = (tool: MainWorkspace['tool']) =>
  toolShortcutLabel(Object.entries(toolShortcuts).find(([, candidate]) => candidate === tool)![0]);

export function ToolStrip({
  workspace: w,
  onIntent: emit,
  busy = false,
  toolAvailability,
  toolFix,
  children,
}: ToolStripProps) {
  const toolButton = (tool: MainWorkspace['tool']) => {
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
  };
  return (
    <section class='main-controls mc-strip' aria-label='Explorer controls'>
      <div class='mc-strip-bar'>
        <div class='mc-buttons' role='group' aria-label='Interaction'>
          {(['pan', 'edit', 'paint', 'touch', 'inspect'] as const).map(toolButton)}
          <div class='mc-tool-pair' role='group' aria-label='Probe tools'>
            {toolButton('point')}
            {toolButton('line')}
            {toolButton('loop')}
          </div>
          <div class='mc-tool-pair' role='group' aria-label='Ribbon tools'>
            {toolButton('ribbon-point')}
            {toolButton('ribbon-line')}
          </div>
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
  paintName,
}: Pick<ToolStripProps, 'workspace' | 'onIntent' | 'busy'> & { paintName?: string }) {
  if (w.tool === 'loop') {
    return (
      <div class='main-controls mc-edit-row' aria-label='Loop tools'>
        <span>Click to place vertices. Double-click the last vertex to close.</span>
      </div>
    );
  }
  if (w.tool === 'touch') {
    return (
      <div class='main-controls mc-edit-row' aria-label='Touch tools'>
        <strong>Drop</strong>
        <span>Click an eligible view or focus it and press Enter.</span>
      </div>
    );
  }
  if (w.tool === 'paint') {
    return (
      <div class='main-controls mc-edit-row' aria-label='Paint tools'>
        <strong>{paintName ?? 'Select a Paint field'}</strong>
        <Numeric
          label='Brush value'
          value={w.brushValue}
          disabled={busy || !paintName}
          change={(value) => emit({ kind: 'brush', value })}
        />
      </div>
    );
  }
  if (w.tool !== 'edit') {
    return null;
  }
  return (
    <div class='main-controls mc-edit-row' aria-label='Edit tools'>
      {check('Edit handles', w.editHandles, (value) => emit({ kind: 'edit-handles', value }), busy)}
    </div>
  );
}

export function ZoomControls({
  workspace: w,
  onIntent: emit,
  busy,
}: Pick<ToolStripProps, 'workspace' | 'onIntent' | 'busy'>) {
  const zoom = w.camera.zoom;
  return (
    <div class='main-controls explorer-zoom' role='group' aria-label='View zoom'>
      <button
        type='button'
        aria-label='Zoom out'
        title='Zoom out'
        disabled={busy || zoom <= viewZoomRange.min}
        onClick={() => emit({ kind: 'zoom', value: Math.max(viewZoomRange.min, zoom / 1.25) })}
      >
        −
      </button>
      <div class='explorer-zoom-value'>
        <Numeric
          label='Zoom'
          value={zoom * 100}
          min={viewZoomRange.min * 100}
          max={viewZoomRange.max * 100}
          step={1}
          disabled={busy}
          change={(value) => emit({ kind: 'zoom', value: value / 100 })}
        />
        <span aria-hidden='true'>%</span>
      </div>
      <button
        type='button'
        aria-label='Zoom in'
        title='Zoom in'
        disabled={busy || zoom >= viewZoomRange.max}
        onClick={() => emit({ kind: 'zoom', value: Math.min(viewZoomRange.max, zoom * 1.25) })}
      >
        +
      </button>
      <button
        type='button'
        aria-label='Fit view'
        title='Fit view'
        disabled={busy}
        onClick={() => emit({ kind: 'fit-camera' })}
      >
        Fit
      </button>
    </div>
  );
}
