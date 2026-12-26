import { untracked, useComputed } from '@preact/signals';
import type { ComponentChildren } from 'preact';

import type { OutputAvailable } from '../looks';
import type { DesktopShowPreset } from '../model/desktop-preset-catalogue';
import type { FieldDocument } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import type { WorkspaceView } from '../model/field-workspace';
import { sceneVersions } from '../model/scene-catalog';
import {
  familyPlay,
  freshDrops,
  onlyRoad,
  resolveChoice,
  resolveSlider,
  resolveSwitch,
  sceneGrid,
  selectedObject,
  sliderText,
  type SceneControlChange,
} from '../model/scene-controls';
import type { SceneChoice, ScenePlay, SceneSlider, SceneSwitch } from '../model/scene-play';
import type { FieldLookPreview } from '../runtime/field-session';
import { Numeric } from './control-fields';
import type { MainControlsCallback } from './main-controls';
import { PresetChoices } from './preset-choices';
import { ViewPresetPicker, type GlobalPreset } from './view-preset-picker';

import './scene-card.css';

/** What the card reads and writes beyond the scene's Look. */
export type SceneCardScene = Readonly<{
  document: FieldDocument;
  selection: readonly string[];
  outputAvailable: OutputAvailable;
  /** The view with its level as drawn now, which an automatic level changes on every frame. */
  readView: () => WorkspaceView;
  edit: (operations: readonly FieldEditOperation[], key: string) => void;
  begin: (key: string, label: string) => void;
  end: () => void;
  freshFood: () => void;
  trigger: (grid: string, event: string) => void;
  openObjects: () => void;
  openSettings: () => void;
}>;

/** The left card: a hint, versions, the few sliders and switches of the scene, and the selected object. */
export function SceneCard({
  scene,
  view,
  card,
  showPresets,
  globalPresets,
  canRestoreLook,
  disabled,
  onPreview,
  onThreshold,
  onIntent,
  onTryDrop,
  children,
}: Readonly<{
  scene: Readonly<{ id: string; tryThis?: string; play?: ScenePlay }>;
  view: WorkspaceView;
  card: SceneCardScene;
  showPresets: readonly DesktopShowPreset[];
  globalPresets: readonly GlobalPreset[];
  canRestoreLook: boolean;
  disabled: boolean;
  onPreview: (preview?: FieldLookPreview) => void;
  onThreshold: (value: number) => void;
  onIntent: MainControlsCallback;
  onTryDrop?: () => void;
  children?: ComponentChildren;
}>) {
  const { document, selection } = card;
  const versions = sceneVersions(scene.id);
  const play = scene.play ?? familyPlay(document, view);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const switches = play.switches?.filter(({ shakes }) => !shakes || !calm);
  const selected = selectedObject(document, view, selection, play.sliders);
  const apply = (label: string, change: SceneControlChange) => {
    if ('threshold' in change) {
      onThreshold(change.threshold);
    } else if ('look' in change) {
      onIntent({ kind: 'look-settings', views: [view.id], changes: change.look });
    } else if (change.operations.length) {
      card.edit(change.operations, `scene-card:${label}`);
    }
  };
  const row = (slider: SceneSlider) => (
    <CardSlider
      key={`${slider.role}:${String(slider.of)}`}
      slider={slider}
      card={card}
      view={view}
      disabled={disabled}
      change={(change) => apply(slider.label, change)}
      replay={() => onIntent({ kind: 'restart-time' })}
    />
  );
  const valueOf = (role: SceneSlider['role']) =>
    resolveSlider({ label: role, role } as SceneSlider, document, view)?.value;
  const offered = ({ when }: Pick<SceneChoice, 'when'>) => !when || valueOf(when.role) === when.value;
  const choices = play.choices?.filter(offered);
  const grid = sceneGrid(document, view)?.id;
  const hint =
    choices
      ?.flatMap((item) =>
        item.role === undefined ? [] : item.options.filter(({ value }) => value === valueOf(item.role)),
      )
      .find(({ tryThis }) => tryThis)?.tryThis ?? scene.tryThis;
  const choice = (item: SceneChoice) => {
    const resolved = resolveChoice(item, document, view);
    return (
      resolved && (
        <div class='scene-card-choice' key={item.label}>
          {!item.list && <span>{item.label}</span>}
          <PresetChoices
            label={item.label}
            list={item.list}
            choices={
              item.role === undefined
                ? item.options.map(({ label, of }) => ({ label, value: of }))
                : item.options.map(({ label, value }) => ({ label, value: String(value) }))
            }
            active={resolved.picked}
            disabled={disabled}
            pick={(of) => {
              card.begin(`scene-card:${item.label}`, item.label);
              apply(item.label, resolved.pick(of));
              card.end();
              if (item.replay) {
                onIntent({ kind: 'restart-time' });
              }
            }}
          />
        </div>
      )
    );
  };
  const toggle = (item: SceneSwitch, name: string) => {
    const resolved = resolveSwitch(item, document, view);
    return (
      resolved && (
        <label class='scene-card-switch' key={item.label}>
          {item.label}
          <input
            type='checkbox'
            role='switch'
            aria-label={name}
            checked={resolved.on}
            disabled={disabled}
            onChange={(event) => {
              card.begin(`scene-card:${name}`, name);
              apply(name, resolved.change(event.currentTarget.checked));
              card.end();
              if (item.replay) {
                onIntent({ kind: 'restart-time' });
              }
            }}
          />
        </label>
      )
    );
  };
  return (
    <section class='main-controls scene-card' aria-label='Scene overview'>
      {hint && <p class='scene-card-hint'>{hint}</p>}
      {versions.length > 0 && (
        // Never disabled: disabling while the scene loads would drop keyboard focus from the row.
        <PresetChoices
          label='Versions'
          choices={versions}
          active={scene.id}
          pick={(id) => {
            // Picking the open version again would restart it and drop its edits.
            if (id !== scene.id) {
              onIntent({ kind: 'scene', id });
            }
          }}
        />
      )}
      {choices?.map(choice)}
      {play.sliders.map(row)}
      {!!switches?.length && (
        <div class='scene-card-switches'>{switches.map((item) => toggle(item, item.label))}</div>
      )}
      {grid &&
        play.events?.filter(offered).map(({ label, buttons }) => (
          <div class='scene-card-choice' key={label} role='group' aria-label={label}>
            <span>{label}</span>
            <div class='scene-card-events'>
              {buttons.map(({ label, event }) => (
                <button
                  key={event}
                  type='button'
                  disabled={disabled}
                  onClick={() => card.trigger(grid, event)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ))}
      {play.drops && (
        <button
          type='button'
          class='scene-card-again'
          disabled={disabled}
          onClick={() => {
            card.begin('scene-card:drops', play.drops!);
            apply(play.drops!, { operations: freshDrops(document, view) });
            card.end();
          }}
        >
          {play.drops}
        </button>
      )}
      {play.again && (
        <button
          type='button'
          class='scene-card-again'
          disabled={disabled}
          onClick={() => onIntent({ kind: 'restart-time' })}
        >
          {play.again}
        </button>
      )}
      {play.clear && (
        <button
          type='button'
          class='scene-card-again'
          disabled={disabled}
          onClick={() => {
            card.begin('scene-card:clear', play.clear!);
            apply(play.clear!, { operations: onlyRoad(document, view) });
            card.end();
          }}
        >
          {play.clear}
        </button>
      )}
      {play.food && (
        <button type='button' class='scene-card-again' disabled={disabled} onClick={card.freshFood}>
          {play.food}
        </button>
      )}
      {play.drop && onTryDrop && (
        <button type='button' class='scene-card-link' disabled={disabled} onClick={onTryDrop}>
          {play.drop === true ? 'Try a drop' : play.drop} ›
        </button>
      )}
      {children}
      {selected && (
        <div class='scene-card-selected' role='group' aria-label={`Selected: ${selected.name}`}>
          <h3>Selected: {selected.name}</h3>
          {selected.onOff && toggle(selected.onOff, `${selected.name} on`)}
          {selected.sliders.map(row)}
          <button type='button' class='scene-card-link' onClick={card.openObjects}>
            Open in Objects ›
          </button>
        </div>
      )}
      {showPresets.length > 0 && (
        <div class='scene-card-looks'>
          <span>Show</span>
          <ViewPresetPicker
            compact
            targets={[{ view, letter: 'A', presets: showPresets }]}
            globals={globalPresets}
            disabled={disabled}
            canRestore={canRestoreLook}
            onPreview={onPreview}
            onIntent={onIntent}
          />
        </div>
      )}
      <button type='button' class='scene-card-link' onClick={card.openSettings}>
        All settings ›
      </button>
    </section>
  );
}

function CardSlider({
  slider,
  card,
  view,
  disabled,
  change,
  replay,
}: Readonly<{
  slider: SceneSlider;
  card: SceneCardScene;
  view: WorkspaceView;
  disabled: boolean;
  change: (change: SceneControlChange) => void;
  replay: () => void;
}>) {
  const level = slider.role === '@view.threshold';
  const resolve = (shown: WorkspaceView) => resolveSlider(slider, card.document, shown, card.outputAvailable);
  // Renders again only when a moving level visibly moves its thumb.
  const drawn = useComputed(() =>
    level ? Math.round(200 * (resolve(card.readView())?.value ?? 0)) / 200 : 0,
  );
  const resolved = resolve(view);
  if (!resolved) {
    return null;
  }
  const { min, max, integer, restart } = resolved;
  // A still level shows exactly; the drawn one is rounded.
  const value = level && Math.abs(drawn.value - resolved.value) > 1 / 300 ? drawn.value : resolved.value;
  const [low, high] = slider.range ?? [min, max];
  const scale = slider.scale === 'log' ? Math.log : (at: number) => at;
  const key = `scene-card:${slider.role}:${String(slider.of)}`;
  return (
    <div
      class='scene-card-slider'
      data-words={!!slider.ends || undefined}
      data-thermal={slider.unit === '°C' || undefined}
    >
      <Numeric
        label={slider.label}
        value={value}
        min={min}
        max={max}
        integer={integer}
        slider
        sliderRange={{ min: Math.max(low, min), max: Math.min(high, max) }}
        logarithmic={slider.scale === 'log'}
        commitOnRelease={restart || slider.replay}
        disabled={disabled}
        readout={(shown) => (slider.wordsOnly ? '' : sliderText(slider, resolved, shown))}
        begin={() => card.begin(key, slider.label)}
        end={card.end}
        change={(next) => {
          const now = level ? untracked(() => resolve(card.readView())) : resolved;
          if (now) {
            change(now.change(next));
          }
          if (slider.replay) {
            replay();
          }
        }}
      />
      {slider.ends && (
        <div class='scene-card-ends' aria-hidden='true'>
          <span>{slider.ends[0]}</span>
          <span>{slider.ends[1]}</span>
        </div>
      )}
      {slider.mark && (
        <div
          class='scene-card-mark'
          style={{
            '--at': (scale(slider.mark.at) - scale(low)) / (scale(high) - scale(low)),
          }}
        >
          <span>{slider.mark.label}</span>
        </div>
      )}
    </div>
  );
}
