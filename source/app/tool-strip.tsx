import type { ComponentChildren } from 'preact';

import type { MainWorkspace } from '../model/field-workspace';
import { viewZoomRange } from '../model/view-transform';
import { ContextPopover } from './context-popover';
import { check, Numeric } from './control-fields';
import { toolShortcutLabel, toolShortcuts } from './explorer-hotkeys';
import type { MainControlsCallback } from './main-controls';

type Tool = MainWorkspace['tool'];

export type ToolStripProps = Readonly<{
  workspace: MainWorkspace;
  onIntent: MainControlsCallback;
  busy?: boolean;
  toolAvailability?: (tool: Tool) => string | null;
  /** What picking the tool does first; on a greyed tool, the fix that lets it be picked. */
  toolFix?: (tool: Tool) => Readonly<{ label: string; run: () => void }> | null;
  /** The scene is about a painted field, so Paint sits in the bar. */
  paintable?: boolean;
  /** Adding a view, rendered last in the bar. */
  children?: ComponentChildren;
}>;

export const toolLabels: Readonly<Record<Tool, string>> = {
  pan: 'Hand',
  edit: 'Edit handles',
  paint: 'Paint',
  touch: 'Drop',
  inspect: 'Inspect',
  point: 'Probe',
  line: 'Line',
  loop: 'Loop',
  'ribbon-point': 'Ribbon point',
  'ribbon-line': 'Ribbon line',
};
const mainTools: readonly Tool[] = ['pan', 'point', 'line', 'loop', 'inspect'];
const moreTools: readonly Tool[] = ['edit', 'paint', 'touch', 'ribbon-point', 'ribbon-line'];

const toolKey = (tool: Tool) =>
  toolShortcutLabel(Object.entries(toolShortcuts).find(([, candidate]) => candidate === tool)![0]);

export function ToolStrip({
  workspace: w,
  onIntent: emit,
  busy = false,
  toolAvailability,
  toolFix,
  paintable = false,
  children,
}: ToolStripProps) {
  const toolButton = (tool: Tool, menu = false) => {
    const reason = toolAvailability?.(tool) ?? null;
    const fix = toolFix?.(tool) ?? null;
    const blocked = reason !== null && !fix;
    return (
      <button
        type='button'
        key={tool}
        disabled={busy || blocked}
        class={reason && fix ? 'mc-fixable' : undefined}
        onClick={() => {
          fix?.run();
          emit({ kind: 'tool', tool });
        }}
        aria-pressed={w.tool === tool}
        aria-keyshortcuts={toolKey(tool)}
        aria-label={reason ? `${toolLabels[tool]}: ${fix?.label ?? reason}` : toolLabels[tool]}
        title={
          fix
            ? `${fix.label}, then use ${toolLabels[tool]}`
            : reason || `${toolLabels[tool]} (${toolKey(tool)})`
        }
      >
        <span>{toolLabels[tool]}</span>
        {menu && <kbd>{toolKey(tool)}</kbd>}
        {menu && blocked && <small>{reason}</small>}
      </button>
    );
  };
  const inBar = (tool: Tool) =>
    mainTools.includes(tool) || tool === w.tool || (tool === 'paint' && paintable);
  return (
    <section class='main-controls mc-strip' aria-label='Explorer controls'>
      <div class='mc-buttons' role='group' aria-label='Interaction'>
        {[...mainTools, ...moreTools].filter(inBar).map((tool) => toolButton(tool))}
      </div>
      <ContextPopover label='More tools' tool={w.tool} anchor='More' mountOnOpen>
        <div class='explorer-more-tools' role='group' aria-label='More tools'>
          {moreTools.map((tool) => toolButton(tool, true))}
        </div>
        <ZoomControls workspace={w} onIntent={emit} busy={busy} />
      </ContextPopover>
      {children}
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
      <div class='main-controls mc-edit-row' aria-label='Drop tools'>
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
      {check('Show handles', w.editHandles, (value) => emit({ kind: 'edit-handles', value }), busy)}
    </div>
  );
}

function ZoomControls({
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
