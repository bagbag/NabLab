import { untracked, useComputed } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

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
  changedApart,
  isSet,
  resolveChoice,
  resolveSlider,
  resolveSwitch,
  sceneGrid,
  selectedObject,
  sliderText,
  type SceneControlChange,
} from '../model/scene-controls';
import type { SceneChoice, SceneEvents, ScenePlay, SceneSlider, SceneSwitch } from '../model/scene-play';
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
  cloud,
  later,
  spent,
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
  /** An electron cloud is shown in the round: what sets only the flat slice stays off the card. */
  cloud?: boolean;
  /** Events that cannot happen yet: their buttons are inactive. */
  later?: readonly string[];
  /** Events that have happened and would do nothing now: their buttons are gone. */
  spent?: readonly string[];
  children?: ComponentChildren;
}>) {
  const { document, selection } = card;
  const versions = sceneVersions(scene.id);
  // Views and versions are buttons where the whole card then fits, else lists that open. Measured as a scene opens and
  // its views arrive, so that nothing changes its form under the hand.
  const self = useRef<HTMLElement>(null);
  const [tightScene, setTightScene] = useState<string>();
  const tight = tightScene === scene.id;
  useLayoutEffect(() => {
    const room = self.current?.closest('.explorer-card');
    if (room && room.scrollHeight > room.clientHeight) {
      setTightScene(scene.id);
    }
  }, [scene.id, showPresets.length]);
  const play = scene.play ?? familyPlay(document, view);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
      replay={() => onIntent({ kind: 'restart-time', mode: 'keep' })}
    />
  );
  const valueOf = (role: SceneSlider['role']) =>
    resolveSlider({ label: role, role } as SceneSlider, document, view)?.value;
  const offered = ({ when }: Readonly<{ when?: SceneChoice['when'] }>) => isSet(when, document, view);
  const flatOnly = ({ role }: SceneSlider) => ['tilt', 'turn', '@look.brightness'].includes(role);
  const switches = play.switches?.filter((item) => (!item.shakes || !calm) && offered(item));
  const choices = play.choices?.filter(offered);
  const grid = sceneGrid(document, view)?.id;
  const events = grid ? (play.events?.filter(offered) ?? []) : [];
  const press = ({ label, event }: SceneEvents['buttons'][number]) => (
    <button
      key={event}
      type='button'
      disabled={disabled || later?.includes(event)}
      style={spent?.includes(event) ? { visibility: 'hidden' } : undefined}
      onClick={() => card.trigger(grid!, event)}
    >
      {label}
    </button>
  );
  const named = events.filter(({ label }) => label !== undefined);
  const small = (label: string | undefined, act: () => void) =>
    label === undefined
      ? []
      : [
          <button key={label} type='button' disabled={disabled} onClick={act}>
            {label}
          </button>,
        ];
  const edit = (key: string, label: string, operations: () => readonly FieldEditOperation[]) => () => {
    card.begin(`scene-card:${key}`, label);
    apply(label, { operations: operations() });
    card.end();
  };
  const again = [
    ...small(
      play.drops,
      edit('drops', play.drops!, () => freshDrops(document, view)),
    ),
    ...small(play.again, () => onIntent({ kind: 'restart-time' })),
    ...small(
      play.clear,
      edit('clear', play.clear!, () => onlyRoad(document, view)),
    ),
    ...small(play.food, card.freshFood),
  ];
  // What the picked options say; a later choice belongs to what an earlier one brought.
  const picked = choices
    ?.flatMap((item): readonly Readonly<{ tryThis?: string; underWay?: string }>[] => {
      if (item.among !== undefined) {
        const named = resolveChoice(item, document, view)?.picked;
        return item.options.filter(({ label }) => label === named);
      }
      return item.role === undefined ? [] : item.options.filter(({ value }) => value === valueOf(item.role));
    })
    .findLast(({ tryThis }) => tryThis);
  const starts = events.filter(({ label }) => label === undefined),
    went =
      starts.length > 0 &&
      starts.every(({ buttons }) => buttons.every(({ event }) => spent?.includes(event))),
    underWay = went ? picked?.underWay : undefined;
  const hint =
    choices?.map((item) => changedApart(item, document, view)).find(Boolean)?.tryThis ??
    switches?.find((item) => {
      const now = item.tryThis && resolveSwitch(item, document, view);
      return now && now.on && !now.waits;
    })?.tryThis ??
    picked?.tryThis ??
    scene.tryThis;
  const opening = (
    <>
      {hint && <p class='scene-card-hint'>{hint}</p>}
      {starts.map(({ buttons }) => (
        <div class='scene-card-start' key={buttons[0].event}>
          {buttons.map(press)}
        </div>
      ))}
    </>
  );
  const choice = (item: SceneChoice) => {
    const resolved = resolveChoice(item, document, view),
      list = item.list === true || (item.list === 'tight' && tight) || undefined;
    return (
      resolved && (
        <div class='scene-card-choice' key={item.label}>
          {!list && <span>{item.label}</span>}
          <PresetChoices
            label={item.label}
            list={list}
            choices={
              item.among !== undefined
                ? item.options.map(({ label }) => ({ label, value: label }))
                : item.role === undefined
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
                onIntent({ kind: 'restart-time', mode: 'keep' });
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
          <span>
            {item.label}
            {resolved.waits && <small>{resolved.waits}</small>}
          </span>
          <input
            type='checkbox'
            role='switch'
            aria-label={name}
            checked={resolved.on && !resolved.waits}
            disabled={disabled || !!resolved.waits}
            onChange={(event) => {
              card.begin(`scene-card:${name}`, name);
              apply(name, resolved.change(event.currentTarget.checked));
              card.end();
              if (item.replay) {
                onIntent({ kind: 'restart-time', mode: 'keep' });
              }
            }}
          />
        </label>
      )
    );
  };
  return (
    <section ref={self} class='main-controls scene-card' aria-label='Scene overview'>
      {underWay ? (
        // In the room that the hint and the button took, so that nothing below moves and no hole stays.
        <div class='scene-card-under-way'>
          <div aria-hidden='true'>{opening}</div>
          <p class='scene-card-hint'>{underWay}</p>
        </div>
      ) : (
        opening
      )}
      {versions.length > 0 && (
        // Never disabled: disabling while the scene loads would drop keyboard focus from the row.
        <PresetChoices
          label='Versions'
          list={tight || undefined}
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
      {play.sliders.filter((slider) => offered(slider) && !(cloud && flatOnly(slider))).map(row)}
      {!!switches?.length && (
        <div class='scene-card-switches'>{switches.map((item) => toggle(item, item.label))}</div>
      )}
      {named.map(({ label, buttons }, k) => (
        <div class='scene-card-choice' key={label} role='group' aria-label={label}>
          <div class='scene-card-named'>
            <span>{label}</span>
            {k === named.length - 1 && again}
          </div>
          <div class='scene-card-events'>{buttons.map(press)}</div>
        </div>
      ))}
      {named.length === 0 && again.length > 0 && <div class='scene-card-events'>{again}</div>}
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
          {selected.sliders.filter((slider) => !(cloud && flatOnly(slider))).map(row)}
          <button type='button' class='scene-card-link' onClick={card.openObjects}>
            Open in Objects ›
          </button>
        </div>
      )}
      {showPresets.length > 0 && !cloud && (
        <div class='scene-card-looks'>
          <ViewPresetPicker
            compact
            tight={tight}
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
  const { kinds } = slider,
    kind = kinds && resolveChoice(kinds, card.document, view);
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
      {kinds && kind && (
        <div class='scene-card-kinds'>
          <PresetChoices
            label={kinds.label}
            list
            choices={kinds.options.map(({ label, value }) => ({ label, value: String(value) }))}
            active={kind.picked}
            disabled={disabled}
            pick={(of) => {
              card.begin(`scene-card:${kinds.label}`, kinds.label);
              change(kind.pick(of));
              card.end();
            }}
          />
        </div>
      )}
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
