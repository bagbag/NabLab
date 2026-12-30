import { computed, signal, untracked, useSignal, type ReadonlySignal } from '@preact/signals';
import { render, type ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import { browserStorage, type DisplayStorage } from '../display';
import { fitLook, layerNames, layerOf, layerReason, lookPresets, on } from '../looks';
import { drawnQuantities } from '../looks';
import { analyticSetupOverview } from '../model/analytic-setup-preset';
import { outputSliceCaption } from '../model/complex-field';
import { globalLookPreset, gravitySetupChoices, scalarSetupTarget } from '../model/desktop-preset-catalogue';
import { directionalCouplerFixture } from '../model/directional-coupler';
import { districtSteps } from '../model/district-scene';
import {
  fieldGroupMemberMotion,
  sceneGrids,
  sliceRateOf,
  type FieldDocument,
  type GridFieldObject,
} from '../model/field-document';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import {
  viewLetter,
  activeViews,
  activeView,
  drawnNumericReadings,
  lineProbeQuantity,
  policyOf,
  viewThresholdQuantity,
  type MainWorkspace,
  type ScalarPolicy,
  type WorkspaceView,
} from '../model/field-workspace';
import { gridSizeRange } from '../model/grid-field';
import { gridSetupFamily } from '../model/grid-setup-preset';
import type { LoopProbe } from '../model/loop-probe';
import { machZehnderPhaseSwitch } from '../model/mach-zehnder-phase-switch';
import { opticalHalfAdderFixture } from '../model/optical-half-adder';
import { opticalTwoBitAdderFixture } from '../model/optical-two-bit-adder';
import { cloudOrbitals } from '../model/orbital-cloud';
import { quantumSetupOverview } from '../model/quantum-setup-preset';
import { defaultProbeLine, defaultProbePoint } from '../model/scalar-probes';
import { needsFlat as toolNeedsFlat, sceneTilt } from '../model/scene-relief';
import { cloudShareRange, tiltHeightRange } from '../model/view-tilt';
import { waveOverviewGrid, waveSetupOverview } from '../model/wave-setup-preset';
import { airShown } from '../runtime/air-pictures';
import {
  fieldSessionOutputFor,
  phaselessFieldSessionOutputFor,
  type FieldSessionOutput,
} from '../runtime/field-session';
import { enabledSourceLeaves, hasMovingSource } from '../runtime/spatial-state';
import { formatSampleValue } from '../visuals';
import { CanvasStage, type CanvasAdjustmentQueue } from './canvas-stage';
import { CellDiagram } from './cell-diagram';
import { ColorScale } from './color-scale';
import { check, Numeric } from './control-fields';
import { DirectionalCouplerControls } from './directional-coupler-controls';
import { DisplayControls } from './display-controls';
import { DrawerHelp, openDrawerDisclosures } from './drawer-block';
import { trackEditOrigins } from './edit-origin';
import { emptyStageBackground, isEmptyStage, usesEmptyStageBackground } from './empty-scene';
import { useExplorerHotkeys } from './explorer-hotkeys';
import { ExplorerShell, SceneTitle, useDrawerNavigation, useToast, type DrawerTab } from './explorer-shell';
import { FastForwardControls } from './fast-forward-controls';
import { FieldPanel } from './field-panel';
import { FieldProbePanel } from './field-probe-panel';
import { publishedViewOutput } from './field-probe-plan';
import { GridHaltNotice } from './grid-panel';
import { kymographColorScale } from './kymograph-scale';
import { activeLookLayerCount, LookLayerChips, LookPanel } from './look-panel';
import { appliedLookPreset } from './look-preset-differences';
import {
  MainController,
  initialMainRecipe,
  sceneReplacesViewLayout,
  type RendererRecoverySetup,
  type RecipeSnapshot,
} from './main-controller';
import { mainSceneCatalog, quantityLabel, selectedViews } from './main-controls';
import { MarkerKey } from './marker-key';
import { MotionPanel } from './motion-panel';
import { ObjectSceneControls } from './object-scene-controls';
import { OpticalHalfAdderControls } from './optical-half-adder-controls';
import { OpticalTwoBitAdderControls } from './optical-two-bit-adder-controls';
import { descendants, outputChoices } from './output-choices';
import { PetrolDesk } from './petrol-desk';
import { PlaybackStrip, Transport } from './playback-bar';
import { QualityPanel } from './quality-panel';
import { RecipeActions } from './recipe-actions';
import { openError, RecipeOpen, type RecipeOpenError } from './recipe-open';
import { RecipeRefusal } from './recipe-refusal';
import { RuntimeDiagnostics } from './runtime-diagnostics';
import { linkHash, openAddressHash, SceneAddress } from './scene-address';
import { SceneBrowser, type SceneBadges } from './scene-browser';
import { SceneCard } from './scene-card';
import { SceneLookControls } from './scene-look-controls';
import { SceneSetup } from './scene-setup';
import { SceneSound } from './scene-sound';
import { ShortcutSheet } from './shortcut-sheet';
import { SlotPeek, SlotStrip, SnapshotSlots } from './snapshot-slots';
import { SoundSwitch } from './sound-switch';
import { sourceMarkTypes } from './source-marker-plan';
import { Sources } from './sources';
import type { SpatialCanvasGesture } from './spatial-canvas-gesture';
import {
  AddView,
  RemoveView,
  SideTag,
  SplitViewControls,
  StageLayoutActions,
  useViewLayout,
  viewGridShape,
  ViewSelector,
  WipeDivider,
} from './split-view';
import { SteamDesk, SteamHead } from './steam-desk';
import { DiagnosticsReadout, ThresholdDock } from './threshold-dock';
import { ToolOptions, ToolStrip } from './tool-strip';
import { WebGpuRequired } from './webgpu-required';
import { FieldHistogram, PointContributions } from './xray-panels';

import './main-explorer.css';

const sceneCardStorageKey = 'nablab:scene-card';

const percent = (share: number) => `${Math.round(100 * share)} %`;
/** A share as a person would try it out: 8 times out of 10. */
const chance = (share: number) => {
  const of100 = Math.round(100 * share);
  return of100 % 10 ? `${of100} times out of 100` : `${of100 / 10} times out of 10`;
};

function readSceneCard() {
  try {
    const saved = browserStorage()?.getItem(sceneCardStorageKey);
    return saved === 'open' || saved === 'folded' ? saved : undefined;
  } catch {
    return undefined;
  }
}

function saveSceneCard(expanded: boolean) {
  try {
    browserStorage()?.setItem(sceneCardStorageKey, expanded ? 'open' : 'folded');
  } catch {
    // The card still folds for the current visit.
  }
}

function appearanceAvailability(
  outputs: readonly FieldSessionOutput[],
  output: FieldRef,
  appearance: 'sourceColors' | 'wavePhase',
): string | null {
  const accepted = outputs.find(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(output));
  if (!accepted) {
    return appearance === 'sourceColors'
      ? 'Source colors require an available accepted output.'
      : 'Wave phase shading requires an available accepted output.';
  }
  return accepted.appearanceAvailability[appearance];
}

function isWebGpuUnavailableStartup(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'webgpu-unavailable';
}

function sceneDisplayName(workspace: MainWorkspace) {
  const { provenance } = workspace.viewState;
  if (provenance.kind === 'preset') {
    return mainSceneCatalog.find(({ id }) => id === provenance.id)?.name ?? provenance.id;
  }
  return provenance.origin === 'imported' ? 'Imported setup' : 'Authored setup';
}

function ScenePreparation({ workspace, morphSeconds }: { workspace: MainWorkspace; morphSeconds: number }) {
  const shown = useSignal<MainWorkspace | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => (shown.value = workspace), 300);
    return () => clearTimeout(timer);
  }, [shown, workspace]);
  return shown.value === workspace ? (
    <div class='explorer-preparing-scene' role='status'>
      Preparing {sceneDisplayName(workspace)}…{morphSeconds > 0 && ` dissolving over ${morphSeconds} s`}
    </div>
  ) : null;
}

/**
 * Reads what changes on every played frame in its own component, so it renders alone and not the whole explorer with
 * it. A hidden drawer tab passes `shown={false}`: it then follows the explorer's renders only.
 */
function Live({ shown = true, children }: { shown?: boolean; children: () => ComponentChildren }) {
  return <>{shown ? children() : untracked(children)}</>;
}

/**
 * A closed drawer tab during a drag: it renders once more as it closes, then keeps that until the drag ends, so an
 * edit costs only what is on screen. It stays mounted, so its scroll position and open sections survive.
 */
function Held({ held, children }: { held: boolean; children: ComponentChildren }) {
  const kept = useRef({ held: false, children });
  if (!held || !kept.current.held) {
    kept.current = { held, children };
  }
  return <>{kept.current.children}</>;
}

type MountedRenderer = Readonly<{
  controller: MainController;
  canvas: HTMLCanvasElement;
  revision: number;
}>;
type RendererRestart = 'idle' | 'starting' | 'failed';

function waitForRendererFrame(unmounted: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const checkVisibility = () => {
      clearTimeout(deadline);
      if (document.visibilityState === 'visible') {
        deadline = setTimeout(() => {
          cleanUp();
          reject(Error('The browser stopped delivering graphics frames'));
        }, 2000);
      }
    };
    const abort = () => {
      cleanUp();
      reject(unmounted.reason);
    };
    const frame = requestAnimationFrame(() => {
      cleanUp();
      resolve();
    });
    const cleanUp = () => {
      clearTimeout(deadline);
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', checkVisibility);
      unmounted.removeEventListener('abort', abort);
    };
    document.addEventListener('visibilitychange', checkVisibility);
    unmounted.addEventListener('abort', abort, { once: true });
    checkVisibility();
  });
}

function MainExplorer({
  renderer,
  restart,
  restartState,
  locationNavigation,
  refused,
}: {
  renderer: ReadonlySignal<MountedRenderer>;
  restart: () => void;
  restartState: ReadonlySignal<RendererRestart>;
  locationNavigation: boolean;
  refused: RecipeOpenError | null;
}) {
  useEffect(() => trackEditOrigins(), []);
  const { controller, canvas, revision } = renderer.value;
  const recovery = controller.rendererRecovery.value;
  const recipeError = useSignal<string | null>(null);
  const recipeOpenError = useSignal<RecipeOpenError | null>(refused);
  const recipeReplacementRevision = useSignal(0);
  /** Canvases of views other than view 0 (the controller's own), by view id while the view exists. */
  const viewCanvases = useMemo(() => new Map<number, HTMLCanvasElement>(), [controller]);
  const spatialGestureOwner = useRef<SpatialCanvasGesture | undefined>(undefined);
  const adjustmentQueue = useMemo<CanvasAdjustmentQueue>(() => ({}), [controller]);
  const startupUnavailable = useSignal(false);
  const navigation = useDrawerNavigation('objects');
  const { tab } = navigation;
  const drawerCollapsed = useSignal(true);
  const zen = useSignal(false);
  const cardOpen = useSignal(!locationNavigation || readSceneCard() !== 'folded');
  const [cardBody, setCardBody] = useState<HTMLElement | null>(null);
  const toggleCard = () => {
    cardOpen.value = !cardOpen.value;
    if (locationNavigation) {
      saveSceneCard(cardOpen.value);
    }
  };
  const openDrawerControl = (tabId: string, selector: string) => {
    navigation.choose(tabId);
    drawerCollapsed.value = false;
    zen.value = false;
    requestAnimationFrame(() => {
      const control = navigation.drawer.body.current?.querySelector<HTMLElement>(
        `[data-drawer-tab="${tabId}"] ${selector}`,
      );
      if (control) {
        openDrawerDisclosures(control);
        control.focus();
      }
    });
  };
  const { message: toast, flash } = useToast();
  useEffect(() => {
    let mounted = true;
    void controller.ready.catch((error: unknown) => {
      if (mounted && isWebGpuUnavailableStartup(error)) {
        startupUnavailable.value = true;
      }
    });
    return () => {
      mounted = false;
    };
  }, [controller, startupUnavailable]);
  const contributionsShown = tab.value === 'xray' && !drawerCollapsed.value;
  useEffect(() => {
    controller.setContributionsWanted(contributionsShown);
    return () => controller.setContributionsWanted(false);
  }, [controller, contributionsShown]);
  const address = useMemo(
    () =>
      new SceneAddress((cause) => {
        recipeOpenError.value = cause === null ? null : openError(cause, 'kept');
      }),
    [recipeOpenError],
  );
  useEffect(
    () => (locationNavigation ? address.follow(controller) : undefined),
    [address, controller, locationNavigation],
  );
  const workspace = controller.workspace.value;
  const loopDraft = useSignal<LoopProbe | null>(null);
  const lastTool = useRef(workspace.tool);
  useLayoutEffect(() => {
    if (lastTool.current !== workspace.tool) {
      lastTool.current = workspace.tool;
      const tool = workspace.tool;
      navigation.follow(
        tool === 'edit' || tool === 'touch'
          ? 'objects'
          : tool === 'inspect' || tool === 'point' || tool === 'line' || tool === 'loop'
            ? 'xray'
            : null,
      );
    }
  }, [workspace.tool]);
  const selection = controller.viewSelection;
  const shown = selectedViews(workspace, selection)[0];
  const acceptedWorkspace = controller.acceptedWorkspace;
  const document = controller.document.value;
  // `controller.committed` changes on every played frame: read it only inside `Live` or a component of its own.
  const published = controller.published.value;
  const [clock, reachedSpeed] = useMemo(
    () => [
      computed(() => controller.committed.value?.time),
      computed(() => {
        const speed = controller.reachedSpeed.value;
        return speed === null ? null : Number(speed.toPrecision(speed < 10 ? 1 : 2));
      }),
    ],
    [controller],
  );
  const phaseSwitch = useMemo(() => machZehnderPhaseSwitch(document), [document]);
  const phaseSwitchPending = useSignal(false);
  const opticalFixture = useMemo(() => opticalHalfAdderFixture(document), [document]);
  const couplerFixture = useMemo(() => directionalCouplerFixture(document), [document]);
  const readCoupler = () => {
    const frame = shown && controller.presentedScene(shown.id);
    const measured = frame?.submitted.directionalCoupler;
    return frame?.document === document &&
      measured?.basis === controller.committed.value?.directionalCouplerBasis
      ? measured
      : undefined;
  };
  const twoBitFixture = useMemo(() => opticalTwoBitAdderFixture(document), [document]);
  const readHalfAdder = () => {
    const frame = shown && controller.presentedScene(shown.id);
    const measured = frame?.submitted.opticalHalfAdder;
    return frame?.document === document &&
      measured?.basis === controller.committed.value?.opticalHalfAdderBasis
      ? measured
      : undefined;
  };
  // The drop takes hammer and cutter only once it has cooled and lies on the anvil.
  const dropWaits = useMemo(
    () =>
      computed(() =>
        [...controller.presentedScenes.value.values()].some(({ submitted: { drop } }) =>
          ['hot', 'cools', 'lifts'].includes(drop?.state ?? ''),
        ),
      ),
    [controller],
  );
  // Once the train has set off, "Set off" does nothing until the scene starts again.
  const setOff = useMemo(
    () =>
      computed(() =>
        [...controller.presentedScenes.value.values()].some(({ submitted: { steam } }) => steam?.goes),
      ),
    [controller],
  );
  const movingSources = useMemo(() => hasMovingSource(document.root, document.root.id), [document.root]);
  const branch = document.root;
  const nodes = branch?.kind === 'group' ? branch.children.flatMap(descendants) : branch ? [branch] : [];
  const sceneEmpty = useMemo(() => isEmptyStage(document), [document]);
  const emptyStage = published && controller.available.value && sceneEmpty;
  const aggregate =
    acceptedWorkspace.scalarAggregate === null
      ? undefined
      : nodes.find((node) => node.id === acceptedWorkspace.scalarAggregate);
  const views = acceptedWorkspace.viewState.views;
  const layout = useViewLayout(controller, views);
  const wiping = layout.layout === 'wipe';
  const wipeEdge = wiping && (layout.divider === 0 ? 'start' : layout.divider === 1 ? 'end' : undefined);
  const wipeTrackWidth = useSignal(0);
  const dividerButton = useRef<HTMLButtonElement>(null);
  const measureWipeTrack = useCallback((width: number) => (wipeTrackWidth.value = width), [wipeTrackWidth]);
  const wipeWidth = wiping ? wipeTrackWidth.value : 0;
  const seam = layout.divider * wipeWidth;
  const wipeSpans =
    wipeWidth > 0
      ? [
          { minX: 0, maxX: seam },
          { minX: seam, maxX: wipeWidth },
        ]
      : undefined;
  const gridShape = viewGridShape(views.length, twoBitFixture !== undefined);
  const provenance = acceptedWorkspace.viewState.provenance;
  const presetId = provenance.kind === 'preset' ? provenance.id : 'droplets';
  const presetSeed = provenance.kind === 'preset' ? provenance.seed : 17;
  const catalogScene = useMemo(
    () => controller.activeSceneLookReference,
    [controller, presetId, presetSeed, document.root.id],
  );
  const drawAvailability = (draw: 'source-colors' | 'wave-phase', output: FieldRef) =>
    appearanceAvailability(
      published?.outputs ?? [],
      output,
      draw === 'source-colors' ? 'sourceColors' : 'wavePhase',
    );
  const outputOf = (output: FieldRef) => fieldSessionOutputFor(published?.outputs, output),
    unavailableNoteOf = (output: FieldRef) => outputOf(output)?.note ?? null,
    phaseUnavailableNoteOf = (output: FieldRef) =>
      phaselessFieldSessionOutputFor(published?.outputs, output)?.note ?? null;
  const globalPresets = useMemo(
    () => lookPresets.map(({ id, group }) => ({ ...globalLookPreset(`look/${id}`, catalogScene)!, group })),
    [catalogScene],
  );
  const lookAvailability = (id: string, subject = shown.subject) => {
    const preset = globalPresets.find((choice) => choice.id === id);
    const draw = preset && layerOf(preset.look, 'field')?.draw;
    // Unavailable drawing capabilities are refused here; a layer without a compatible reading keeps its reason.
    return draw === 'source-colors' || draw === 'wave-phase' ? drawAvailability(draw, subject) : null;
  };
  const globalPresetsFor = (targets: readonly WorkspaceView[]) =>
    globalPresets.map((preset) => ({
      ...preset,
      unavailable: targets.some((view) => !!lookAvailability(preset.id, view.subject)),
    }));
  for (const id of viewCanvases.keys()) {
    if (!views.some((view) => view.id === id)) {
      viewCanvases.delete(id);
    }
  }
  const viewCanvas = (id: number) => {
    if (id === 0) {
      return canvas;
    }
    let found = viewCanvases.get(id);
    if (!found) {
      found = globalThis.document.createElement('canvas');
      found.setAttribute('aria-label', 'Rendered field');
      viewCanvases.set(id, found);
    }
    return found;
  };
  const handleIntent = (intent: Parameters<MainController['handle']>[0]) => {
    if (intent.kind === 'tool' && (intent.tool === 'point' || intent.tool === 'line')) {
      const desired = controller.workspace.value;
      // Picking a probe tool places its probe on the first selected view; a click places it on the view clicked.
      const view = controller.viewSelection[0];
      if (controller.replacementPending.value || toolReason(intent.tool)) {
        return;
      }
      const probes = desired.probes;
      controller.setWorkspace({
        ...desired,
        tool: intent.tool,
        probes:
          intent.tool === 'point'
            ? {
                ...probes,
                point: probes.point ?? { view, position: [...defaultProbePoint] },
              }
            : {
                ...probes,
                line: probes.line ?? { view, start: [...defaultProbeLine[0]], end: [...defaultProbeLine[1]] },
              },
      });
      return;
    }
    if (intent.kind === 'tool' && intent.tool === 'touch') {
      if (controller.replacementPending.value || toolReason('touch')) {
        return;
      }
      controller.handle(intent);
      return;
    }
    controller.handle(intent);
    const message = {
      playing: intent.kind === 'playing' && (intent.value ? 'Playing' : 'Paused'),
      reset: intent.kind === 'reset' && 'Scene reset',
      'random-scene': 'Random scene',
    }[intent.kind as string];
    if (message) {
      flash(message);
    }
  };

  const startedAgain = controller.startedAgain.value;
  useEffect(() => {
    if (startedAgain) {
      flash('The simulation broke and starts again');
    }
  }, [startedAgain, flash]);

  const [sound] = useState(() => new SceneSound());
  useEffect(() => sound.dispose, [sound]);
  useEffect(() => {
    let handle: number;
    const frame = (now: number) => {
      const shownBy = renderer.peek().controller;
      void shownBy.frame(now);
      sound.follow(shownBy.hearing, shownBy.playingSpeed);
      handle = requestAnimationFrame(frame);
    };
    handle = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(handle);
  }, [renderer, sound]);

  const sceneBrowserOpen = useSignal(false);
  const sceneBrowserError = useSignal<RecipeOpenError | null>(null);
  const browserShown = sceneBrowserOpen.value;
  const browseButton = useRef<HTMLButtonElement>(null);
  const fieldStage = useRef<HTMLElement>(null);
  const focusAfterBrowse = useRef<'opener' | 'field' | null>(null);
  const sceneBadges = useSignal<ReadonlyMap<string, SceneBadges> | undefined>(undefined);
  useEffect(() => {
    if (!browserShown || sceneBadges.peek()) {
      return;
    }
    // Badges need every scene's whole recipe: about 100 ms, so in short turns once the browser shows.
    const badges = new Map<string, SceneBadges>();
    let timer = setTimeout(function work() {
      const end = performance.now() + 8;
      while (badges.size < mainSceneCatalog.length && performance.now() < end) {
        const { id } = mainSceneCatalog[badges.size];
        const { document, workspace } = initialMainRecipe(id);
        badges.set(id, {
          grid: sceneGrids(document).some(({ running }) => running),
          views: workspace.viewState.views.length,
        });
      }
      if (badges.size < mainSceneCatalog.length) {
        timer = setTimeout(work);
      } else {
        sceneBadges.value = badges;
      }
    });
    return () => clearTimeout(timer);
  }, [browserShown]);
  const openSceneBrowser = () => {
    browseButton.current?.focus({ preventScroll: true });
    sceneBrowserError.value = null;
    sceneBrowserOpen.value = true;
  };
  const closeSceneBrowser = (destination: 'opener' | 'field') => {
    focusAfterBrowse.current = destination;
    sceneBrowserOpen.value = false;
  };
  useLayoutEffect(() => {
    if (!browserShown && focusAfterBrowse.current) {
      // Move focus after the dialog's cleanup has released its native modal focus.
      const target = focusAfterBrowse.current === 'field' ? fieldStage.current : browseButton.current;
      focusAfterBrowse.current = null;
      target?.focus({ preventScroll: true });
    }
  }, [browserShown]);
  const helpOpen = useSignal(false);
  const tabShown = (id: string) => tab.value === id && !drawerCollapsed.value && !zen.value;
  const drawerHeld = (id: string) => controller.gestureActive && !tabShown(id);
  const toggleZen = () => (zen.value = !zen.value);
  const sceneName = sceneDisplayName(acceptedWorkspace);
  useEffect(() => {
    if (locationNavigation) {
      window.document.title = `${sceneName} · NabLab`;
    }
  }, [locationNavigation, sceneName]);
  const share = async () => {
    if (!(await controller.finishPaint())) {
      return;
    }
    let url: string;
    try {
      const link = new URL(window.location.href);
      link.hash = await linkHash(controller.snapshotForRecipe());
      url = link.href;
      recipeError.value = null;
    } catch (cause) {
      recipeError.value = cause instanceof Error ? cause.message : String(cause);
      return;
    }
    try {
      if (navigator.share) {
        await navigator.share({ title: `${sceneName} · NabLab`, url });
        return;
      }
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') {
        return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      flash('Link copied');
    } catch {
      recipeError.value = 'The link could not be copied. Copy it from the address bar.';
    }
  };
  const openEmptyStageAdd = () => {
    openDrawerControl('objects', '[aria-label="Add object types"] button:not(:disabled)');
  };
  const preparing = controller.preparingReplacement.value;
  const busy = !controller.available.value;
  /** The painted field the first shown view is about, or that its grid reads: what Paint is for here. */
  const paintedField = (() => {
    const subject = nodes.find(({ id }) => id === shown.subject.object);
    const inputs = subject?.kind === 'grid' ? Object.values(subject.grid.inputs) : [];
    return nodes.find(
      (node) =>
        node.kind === 'field' &&
        node.producer.kind === 'painted' &&
        (node === subject || inputs.some((input) => input?.object === node.id)),
    );
  })();
  const needsFlat = (tool: MainWorkspace['tool']) => toolNeedsFlat(workspace, tool);
  const toolReason = (tool: MainWorkspace['tool']) => {
    if (needsFlat(tool)) {
      return 'Works in the flat view.';
    }
    if (tool === 'paint') {
      const target = controller.paintSubject.value;
      return !target
        ? toolFix(tool)
          ? null
          : 'Select a Paint field.'
        : target.ready
          ? null
          : 'Pause before painting a moving field.';
    }
    if (tool === 'touch') {
      if (controller.replacementPending.value) {
        return 'Drop is unavailable while a scene is replacing.';
      }
      const visible =
        typeof layout.layout === 'number'
          ? [layout.layout]
          : wipeEdge
            ? [views[wipeEdge === 'start' ? 1 : 0].id]
            : views.map(({ id }) => id);
      return visible.some((id) => controller.rippleViews.value.includes(id))
        ? null
        : 'Choose a directly shown Wave value, Water Surface/Depth, Composition, Crystal atoms, or creatures.';
    }
    if (tool === 'ribbon-point' || tool === 'ribbon-line') {
      const selected = publishedViewOutput(
        acceptedWorkspace,
        published?.outputs,
        controller.viewSelection[0],
      );
      if (!selected || layerReason({ kind: 'ribbons' }, selected.output)) {
        return 'Ribbons need a scalar or Flow output.';
      }
      return on(layerOf(selected.view.look, 'ribbons')) ? null : 'Turn on Ribbons in Look first.';
    }
    if (tool === 'loop') {
      return controller.replacementPending.value
        ? 'Probe placement is unavailable while a replacement is pending.'
        : null;
    }
    if (tool !== 'point' && tool !== 'line') {
      return null;
    }
    if (controller.replacementPending.value) {
      return 'Probe placement is unavailable while a replacement is pending.';
    }
    const view = views.find(({ id }) => id === controller.viewSelection[0]);
    const readings = view ? drawnNumericReadings(view, controller.outputAvailable) : [];
    if (!view || !readings.length) {
      return 'Turn on a layer that draws a numeric quantity before placing probes.';
    }
    return readings.some(
      (quantity) => publishedViewOutput(acceptedWorkspace, published?.outputs, view.id, quantity)?.descriptor,
    )
      ? null
      : 'The drawn numeric output is not available in the accepted field.';
  };
  /** What picking a tool does first: Paint selects the scene's painted field, a greyed ribbon tool turns Ribbons on. */
  const toolFix = (tool: MainWorkspace['tool']): Readonly<{ label: string; run: () => void }> | null => {
    if (needsFlat(tool)) {
      return { label: 'Go back to the flat view', run: () => controller.setTilted(false) };
    }
    if (tool === 'paint') {
      return paintedField && !controller.paintSubject.value && !controller.replacementPending.value
        ? { label: `Select ${paintedField.name}`, run: () => controller.selectObject(paintedField.id) }
        : null;
    }
    if (tool !== 'ribbon-point' && tool !== 'ribbon-line') {
      return null;
    }
    const selected = publishedViewOutput(acceptedWorkspace, published?.outputs, controller.viewSelection[0]);
    return selected &&
      !layerReason({ kind: 'ribbons' }, selected.output) &&
      !on(layerOf(selected.view.look, 'ribbons'))
      ? {
          label: 'Turn on Ribbons',
          run: () =>
            handleIntent({
              kind: 'look-settings',
              views: controller.viewSelection,
              changes: { layers: { ribbons: { hidden: undefined } } },
            }),
        }
      : null;
  };
  const afterCanvasAdjustment = (action: () => void) => {
    adjustmentQueue.active?.finish();
    if (adjustmentQueue.work) {
      void adjustmentQueue.work.then(action);
    } else {
      action();
    }
  };
  const undo = () =>
    afterCanvasAdjustment(() => {
      if (controller.canUndo) {
        const step = controller.undoLabel;
        controller.undo();
        flash(step ? `Undo: ${step}` : 'Undo');
      }
    });
  const redo = () =>
    afterCanvasAdjustment(() => {
      if (controller.canRedo) {
        const step = controller.redoLabel;
        controller.redo();
        flash(step ? `Redo: ${step}` : 'Redo');
      }
    });
  const toggleSolo = () => {
    if (controller.soloName.value !== null) {
      controller.endSolo();
      return;
    }
    if (workspace.selection.length > 1) {
      flash('Select one source to solo it');
      return;
    }
    const target = nodes.find((node) => node.id === workspace.selection[0]),
      choice = target && outputChoices([target])[0];
    if (busy || workspace.tool !== 'edit' || !choice) {
      flash('Select a source in Edit to solo it.');
      return;
    }
    controller.startSolo(choice.output, target.name);
  };
  const mutate = () => {
    if (!controller.canMutate) {
      flash('Nothing to mutate here.');
      return;
    }
    handleIntent({ kind: 'mutate' });
  };
  /** An opened recipe or a recalled slot replaces the whole setup and starts at A in the grid (#view-shape). */
  const replaceSetup = (document: FieldDocument, next: MainWorkspace) => {
    recipeReplacementRevision.value++;
    recipeOpenError.value = null;
    sceneBrowserError.value = null;
    controller.replace(document, { ...next, tool: 'pan' });
  };
  const recallSlot = useRef<(setup: RecipeSnapshot) => void>(() => {});
  recallSlot.current = ({ document, workspace: next }) => {
    if (!controller.available.value) {
      return;
    }
    replaceSetup(document, next);
    if (sceneBrowserOpen.value) {
      closeSceneBrowser('field');
    }
    flash('Slot recalled');
  };
  /** The view whose full still is used for a slot. */
  const shownViewId =
    typeof layout.layout === 'number' ? layout.layout : views[wipeEdge === 'start' ? 1 : 0].id;
  const slots = useMemo(
    () =>
      new SnapshotSlots(
        (setup) => recallSlot.current(setup),
        () => renderer.peek().controller.fastForward.peek().holdSeconds,
      ),
    [renderer],
  );
  const restartButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!recovery) {
      return;
    }
    slots.cancel();
    spatialGestureOwner.current = undefined;
    sceneBrowserOpen.value = false;
    helpOpen.value = false;
    recipeReplacementRevision.value++;
    const frame = requestAnimationFrame(() => restartButton.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [controller, recovery, slots]);
  // Slot 0 is the back slot: every committed scene change stores the setup it left there (fx-d18eq); the still is
  // taken when the change is requested, while the old picture is on the canvas.
  useLayoutEffect(() => {
    controller.slotSurface = () => shownViewId;
    controller.morphPanes = () => {
      if (!wiping) {
        return;
      }
      if (wipeEdge) {
        return new Map([[shownViewId, {}]]);
      }
      return new Map([
        [views[0].id, { maxX: seam }],
        [views[1].id, { minX: seam }],
      ]);
    };
    controller.onLeave = (setup, still) => slots.pin(0, setup, still);
    return () => {
      controller.slotSurface = undefined;
      controller.morphPanes = undefined;
      controller.onLeave = undefined;
    };
  });
  const structural = (allowed: boolean, action: () => Promise<unknown>) => {
    if (allowed) {
      void action().catch((error: unknown) => {
        controller.error.value = error instanceof Error ? error.message : String(error);
      });
    }
  };
  useExplorerHotkeys({
    busy,
    mutate,
    cancelPlacement: () => {
      const armed =
        controller.cancelRecordPlate() || controller.placement.value !== null || loopDraft.peek() !== null;
      loopDraft.value = null;
      controller.placement.value = null;
      return armed;
    },
    removeProbe: () => {
      const { tool } = controller.workspace.value;
      if (tool !== 'point' && tool !== 'line' && tool !== 'loop') {
        return false;
      }
      controller.removeProbe(tool);
      return true;
    },
    removeSelection: () => {
      const propId = controller.selectedProp.value;
      if (propId) {
        structural(!controller.replacementPending.value, () =>
          controller.edit([{ kind: 'remove-decor-prop', propId }]),
        );
      } else {
        structural(controller.canRemoveSelection(), () => controller.removeSelection());
      }
    },
    duplicateSelection: () =>
      structural(controller.canDuplicateSelection(), () => controller.duplicateSelection()),
    pinSlot: (slot) => {
      if (slot === 0) {
        flash('Slot 0 holds the setup you left; it cannot be pinned.');
      } else if (!busy) {
        const pin = () => {
          const setup = controller.snapshotForRecipe();
          slots.pin(slot, setup, controller.captureSlotStill(setup, shownViewId));
          flash(`Pinned slot ${slot}`);
        };
        if (controller.painting.value) {
          void controller.finishPaint().then((completed) => {
            if (completed && controller.available.value) {
              pin();
            }
          });
        } else {
          pin();
        }
      }
    },
    slotPress: (slot) => {
      if (!busy && !slots.press(slot) && !slots.slots.value.has(slot)) {
        flash(
          slot === 0 ? 'Nothing to go back to yet.' : `Slot ${slot} is empty. Shift+${slot} pins the setup.`,
        );
      }
    },
    slotRelease: (slot) => slots.release(slot),
    slotCancel: () => slots.cancel(),
    soloActive: controller.soloName.value !== null,
    toggleSolo,
    endSolo: () => controller.endSolo(),
    comparing: views.length > 1,
    helpOpen: helpOpen.value,
    sceneBrowserOpen: sceneBrowserOpen.value,
    openSceneBrowser,
    zenActive: zen.value,
    toggleZen,
    toggleHelp: () => (helpOpen.value = !helpOpen.value),
    closeHelp: () => (helpOpen.value = false),
    toolReason,
    toolFixable: (tool) => toolFix(tool) !== null,
    undo,
    redo,
    togglePlaying: () => void handleIntent({ kind: 'playing', value: !workspace.playback.playing }),
    step: () => {
      if (!workspace.playback.playing) {
        void handleIntent({ kind: 'step' });
      }
    },
    restartTime: () => void handleIntent({ kind: 'restart-time' }),
    foldDrawer: () => {
      drawerCollapsed.value = true;
    },
    flip: () => flash(`Showing ${layout.cycle()}`),
    wipe: layout.toggleWipe,
    selectTool: (tool) => {
      toolFix(tool)?.run();
      handleIntent({ kind: 'tool', tool });
    },
    boostPress: () => controller.boostPress(),
    boostRelease: () => controller.boostRelease(),
    boostCancel: () => controller.boostCancel(),
  });

  const overviewView = activeViews(acceptedWorkspace)[0];
  const lineProbeConsumerVisible = tab.value === 'xray' && !drawerCollapsed.value,
    lineProbe = lineProbeConsumerVisible ? workspace.probes.line : null,
    lineProbeView = lineProbe && views.find((view) => view.id === lineProbe.view),
    lineProbeOutput = lineProbe && lineProbeQuantity(workspace, controller.outputAvailable);
  const readLineProbeScale =
    lineProbeView && lineProbeOutput
      ? () => {
          const controls = controller.getQuantityControls(lineProbeView.id, lineProbeOutput);
          return kymographColorScale(
            lineProbeView,
            lineProbeOutput,
            controls?.bounds ?? policyOf(lineProbeView, lineProbeOutput).bounds,
            controls?.fieldRange,
            controller.outputAvailable,
          );
        }
      : undefined;
  const scenePresetId = provenance.kind === 'preset' ? provenance.id : undefined;
  const requestedViews = activeViews(workspace);
  const showPresets = useMemo(
    () =>
      new Map(
        [overviewView, ...requestedViews].map((view) => [
          fieldRefKey(view.subject),
          controller.showPresetsFor(view, catalogScene, scenePresetId),
        ]),
      ),
    [overviewView, requestedViews, controller, catalogScene, scenePresetId, document],
  );
  const showPresetsFor = (view: WorkspaceView) => showPresets.get(fieldRefKey(view.subject)) ?? [];
  const panelProps = {
    workspace,
    views: selection,
    readDisplayWorkspace: () => controller.displayWorkspace,
    readScalarControls: (view: number, quantity: FieldRef) => controller.getQuantityControls(view, quantity),
    outputUnits: (quantity: FieldRef) => controller.outputUnits(quantity),
    outputDistanceAccuracy: (quantity: FieldRef) => controller.outputDistanceAccuracy(quantity),
    onIntent: handleIntent,
    onLookPreview: controller.previewLook,
    showPresetsFor,
    presetLookFor: (view: WorkspaceView) => {
      const preset = appliedLookPreset(view, showPresetsFor(view), globalPresets);
      return preset && fitLook(preset.look, view.subject);
    },
    drawnSamples: controller.drawnSamples.value,
    outputs: outputChoices(nodes),
    outputAvailable: controller.outputAvailable,
    hasWetShoreline: controller.hasWetShoreline,
    hasGasInlet: controller.hasGasInlet,
    trailsAvailable: movingSources || !!published?.hasTrails,
    appearanceAvailability: drawAvailability,
    lookAvailability,
    outputNote: unavailableNoteOf(shown.subject),
    rangeAvailability: (range: ScalarPolicy['rangeMode']) =>
      ['full', 'estimated', 'stress'].includes(range) ? 'GPU range estimate integration is pending' : null,
    fitCurrentRangeUnavailable: (quantity?: FieldRef) =>
      controller.fitCurrentRangeUnavailable(selection, quantity),
    aggregate:
      aggregate?.kind === 'group' && aggregate.aggregate?.kind === 'scalar'
        ? {
            method: aggregate.aggregate.method,
            units: aggregate.aggregate.units,
            memberMotion: aggregate.memberMotion,
          }
        : undefined,
    memberStrengths:
      aggregate?.kind === 'group'
        ? aggregate.children.map((node) =>
            node.kind === 'field'
              ? node.gain
              : node.kind === 'group' && node.aggregate?.kind === 'scalar'
                ? node.aggregate.gain
                : 0,
          )
        : [],
    symmetry: document.symmetry,
    paintDataSamples: controller.paintSubject.value?.samples,
    // Merged-away sources are gone until Reset, so they are not counted.
    sourceCount: branch ? enabledSourceLeaves(document.root, branch.id, published ?? undefined).length : 0,
    busy,
  };
  /** A hidden tab's panels show their readings as of the last explorer render, not every new one. */
  const panelPropsIn = (tabId: string): typeof panelProps =>
    tabShown(tabId)
      ? panelProps
      : {
          ...panelProps,
          outputUnits: (quantity) => untracked(() => panelProps.outputUnits(quantity)),
          outputAvailable: (quantity) => untracked(() => panelProps.outputAvailable(quantity)),
          hasWetShoreline: (quantity) => untracked(() => panelProps.hasWetShoreline(quantity)),
          hasGasInlet: (quantity) => untracked(() => panelProps.hasGasInlet(quantity)),
          readDisplayWorkspace: () => untracked(panelProps.readDisplayWorkspace),
          readScalarControls: (view, quantity) =>
            untracked(() => panelProps.readScalarControls(view, quantity)),
          outputDistanceAccuracy: (quantity) => untracked(() => panelProps.outputDistanceAccuracy(quantity)),
          fitCurrentRangeUnavailable: (quantity) =>
            untracked(() => panelProps.fitCurrentRangeUnavailable(quantity)),
        };
  const gridLegendIndex =
    layout.layout === 'grid' && views.length > 1 ? views.findIndex(({ id }) => id === shown.id) : -1;
  /** A knife-edge picture is grey without a scale. */
  const greyPicture = (view: (typeof views)[number]) => {
    const node = nodes.find(({ id }) => id === view.subject.object);
    return (
      node?.kind === 'grid' &&
      airShown(node, view.look, drawnQuantities(view.look, view.subject).field)?.shows === 'knife'
    );
  };
  const legendFor = (view: (typeof views)[number], letter?: string) =>
    !greyPicture(view) && (
      <ColorScale
        key={view.id}
        {...panelProps}
        views={[view.id]}
        viewLetter={letter}
        scene={document}
        onOpenLook={({ layer, kind }) => {
          if (wiping) {
            controller.selectViews([view.id]);
          }
          const block = layer === 'contours' ? 'Contours' : 'Field';
          const control =
            kind === 'range' ? '[aria-label$="scale settings" i] [role="combobox"]' : '.mc-layer-body select';
          openDrawerControl('look', `[aria-label="${block} layer"] ${control}`);
        }}
        caption={outputSliceCaption(document.root, view.subject.object)}
        phaseUnavailableNoteOf={phaseUnavailableNoteOf}
        quantityControls={(ref) => controller.getQuantityControls(view.id, ref)}
      />
    );

  const overviewObject = nodes.find(({ id }) => id === overviewView.subject.object);
  const overviewScalarGroup = scalarSetupTarget(document.root, overviewObject);
  const waveGrid = useMemo(
    () => waveOverviewGrid(document, overviewView.subject.object),
    [document, overviewView.subject.object],
  );
  const waveSetup = useMemo(
    () =>
      waveGrid &&
      waveSetupOverview(
        document.root,
        waveGrid,
        workspace.selection.length === 1 ? workspace.selection[0] : undefined,
      ),
    [document.root, waveGrid, workspace.selection],
  );
  const overviewGrid =
    waveGrid ??
    (overviewObject?.kind === 'grid' && gridSetupFamily(overviewObject.grid.solver)
      ? overviewObject
      : undefined);
  const quantumSetup = useMemo(() => {
    if (overviewGrid?.grid.solver !== 'quantum') {
      return;
    }
    const overview = quantumSetupOverview(document, overviewGrid);
    if (overviewGrid.grid.inputs.potential) {
      return overview;
    }
    return {
      ...overview,
      choices: overview.choices.filter((choice) => !choice.requiresPotential),
      applied: overview.applied?.requiresPotential ? undefined : overview.applied,
    };
  }, [document, overviewGrid]);
  const overviewPresets = showPresets.get(fieldRefKey(overviewView.subject)) ?? [];
  const overviewReading = viewThresholdQuantity(overviewView, controller.outputAvailable);
  const overviewScene =
    provenance.kind === 'preset' && overviewPresets.length
      ? mainSceneCatalog.find(({ id }) => id === provenance.id)
      : undefined;
  const cardScene =
    provenance.kind === 'preset'
      ? mainSceneCatalog.find(({ id }) => id === provenance.id)
      : { id: '', name: sceneName };
  const analyticSetup = useMemo(
    () => analyticSetupOverview(document.root, overviewView.subject.object),
    [document.root, document.root.id, overviewView.subject.object],
  );
  const gravityOverview =
    !analyticSetup &&
    (overviewPresets.some(({ key }) => key.startsWith('gravity/')) ||
      scenePresetId?.startsWith('gravity-') === true);
  const gravitySetup = useMemo(
    () =>
      gravityOverview && workspace.selection.length === 1
        ? gravitySetupChoices(document.root, workspace.selection[0])
        : undefined,
    [gravityOverview, workspace.selection, document.root, document.root.id],
  );
  const gravityGroup = gravitySetup?.group ?? (aggregate?.kind === 'group' ? aggregate : undefined);
  const gravityMembers =
    gravityOverview && gravityGroup ? fieldGroupMemberMotion(document.root, gravityGroup.id) : undefined;
  const readOverviewThreshold = (quantity: FieldRef) =>
    policyOf(activeView(controller.displayWorkspace, overviewView.id) ?? overviewView, quantity);
  const cardShown = cardOpen.value && !zen.value;
  const { tilt } = workspace.camera,
    openingTilt = sceneTilt(workspace),
    cloud = tilt?.cloud,
    orbitals = openingTilt?.cloud && cloudOrbitals(document),
    cloudMissing = typeof orbitals === 'string' ? orbitals : undefined;
  const flatOnly = (['arrows', 'analysis'] as const).filter(
    (kind) => !cloud && on(layerOf(overviewView.look, kind)),
  );
  const district = overviewObject?.kind === 'grid' && overviewObject.appearance === 'district';
  // A height that is computed, or the scene's own, is not exaggerated.
  const ownHeights = district || tilt?.round !== undefined;
  const districtShown =
    district &&
    airShown(
      overviewObject,
      overviewView.look,
      drawnQuantities(overviewView.look, overviewView.subject).field,
    )?.shows === 'gas';
  const sceneControls = (tilt ||
    districtShown ||
    phaseSwitch ||
    twoBitFixture ||
    couplerFixture ||
    opticalFixture) && (
    <>
      {tilt && (!cloud || cloudMissing) && (
        <small>
          {cloudMissing ??
            `${ownHeights ? '' : 'Heights are exaggerated. '}Turn the picture with the right mouse button or two fingers.`}
          {flatOnly.length > 0 &&
            ` ${flatOnly.map((kind) => layerNames[kind]).join(' and ')} ${flatOnly.length > 1 || flatOnly[0] === 'arrows' ? 'show' : 'shows'} only in the flat view.`}
        </small>
      )}
      {districtShown && (
        <div class='explorer-damage-key'>
          <ul aria-label='Damage'>
            {districtSteps.map(({ name, colour }) => (
              <li key={name} style={{ '--colour': colour }}>
                {name}
              </li>
            ))}
          </ul>
          <p>The way over the roofs is missing, so the wave weakens less than a real one.</p>
        </div>
      )}
      {cloud && !cloudMissing && (
        <div class='explorer-cloud-notes'>
          <p>{chance(cloud.share)} the electron is inside this skin.</p>
          <p>Turn it with the right mouse button or two fingers.</p>
          <p class='explorer-phase-key'>
            <i aria-hidden='true' />
            <span>Colour is the phase of its wave. Opposite colours cancel.</span>
          </p>
        </div>
      )}
      {cloud && !cloudMissing && (
        <label class='scene-card-switch'>
          <span>Cut open</span>
          <input
            type='checkbox'
            role='switch'
            checked={!cloud.whole}
            onChange={({ currentTarget: { checked } }) =>
              controller.changeTilt(() => ({ cloud: { ...cloud, whole: checked ? undefined : true } }))
            }
          />
        </label>
      )}
      {phaseSwitch && (
        <section class='explorer-mach-zehnder-phase-switch' aria-label='Lower beam'>
          <button
            type='button'
            aria-pressed={phaseSwitch.opposed}
            disabled={busy || controller.replacementPending.value || phaseSwitchPending.value}
            onClick={() => {
              const current = machZehnderPhaseSwitch(controller.document.value);
              if (!current || phaseSwitchPending.value) {
                return;
              }
              phaseSwitchPending.value = true;
              controller.endPropertyGesture();
              void controller
                .edit(current.operations)
                .catch(() => undefined)
                .finally(() => {
                  phaseSwitchPending.value = false;
                });
            }}
          >
            Flip the lower beam
          </button>
        </section>
      )}
      {twoBitFixture && (
        <Live shown={cardShown}>
          {() => (
            <OpticalTwoBitAdderControls
              fixture={twoBitFixture}
              readout={controller.committed.value?.opticalTwoBit}
              playing={acceptedWorkspace.playback.playing}
              disabled={busy || controller.replacementPending.value}
              onInput={(id, enabled) => {
                return controller.edit([{ kind: 'set-enabled', targets: [id], enabled }]);
              }}
            />
          )}
        </Live>
      )}
      {couplerFixture && (
        <Live shown={cardShown}>
          {() => (
            <DirectionalCouplerControls
              fixture={couplerFixture}
              readout={readCoupler()}
              disabled={busy || controller.replacementPending.value}
              onChange={(patches) => {
                controller.endPropertyGesture();
                return controller.edit([
                  { kind: 'patch-painted-values', target: couplerFixture.guide.id, patches },
                ]);
              }}
            />
          )}
        </Live>
      )}
      {opticalFixture && (
        <Live shown={cardShown}>
          {() => (
            <OpticalHalfAdderControls
              fixture={opticalFixture}
              readout={readHalfAdder()}
              playing={acceptedWorkspace.playback.playing}
              disabled={busy || controller.replacementPending.value}
              onInput={(id, enabled) => {
                return controller.edit([{ kind: 'set-enabled', targets: [id], enabled }]);
              }}
            />
          )}
        </Live>
      )}
    </>
  );
  const setOverviewThreshold = (threshold: number) => {
    if (overviewReading) {
      handleIntent({
        kind: 'scalar-threshold',
        views: [overviewView.id],
        quantity: overviewReading,
        threshold,
      });
    }
  };
  // A scene that one drives has a desk with all it can do in place of its card.
  const train = nodes.find(
    (node): node is GridFieldObject => node.kind === 'grid' && node.grid.solver === 'steam',
  );
  const petrol = nodes.find(
    (node): node is GridFieldObject => node.kind === 'grid' && node.grid.solver === 'petrol',
  );
  const sceneCard =
    train || petrol ? undefined : cardScene ? (
      <SceneCard
        scene={cardScene}
        view={overviewView}
        card={{
          document,
          selection: workspace.selection,
          outputAvailable: controller.outputAvailable,
          readView: () => activeView(controller.displayWorkspace, overviewView.id) ?? overviewView,
          edit: (operations, key) => {
            void controller.edit(operations, key);
          },
          begin: controller.beginPropertyGesture.bind(controller),
          end: () => controller.endPropertyGesture(),
          freshFood: () => controller.freshFood(),
          trigger: (grid, event) => controller.triggerGrid(grid, event),
          openObjects: () => openDrawerControl('objects', 'input[aria-label="Source name"]'),
          openSettings: () => openDrawerControl('scene', ':is(button, select, input)'),
        }}
        showPresets={overviewPresets}
        globalPresets={globalPresetsFor([overviewView])}
        canRestoreLook={controller.canRestoreLook(overviewView.id)}
        disabled={busy || controller.replacementPending.value}
        onPreview={controller.previewLook}
        onThreshold={setOverviewThreshold}
        onIntent={handleIntent}
        cloud={!!cloud}
        later={dropWaits.value ? ['hammer', 'snip'] : undefined}
        spent={setOff.value ? ['go'] : undefined}
        onTryDrop={
          toolReason('touch') === null ? () => handleIntent({ kind: 'tool', tool: 'touch' }) : undefined
        }
      >
        {sceneControls}
      </SceneCard>
    ) : (
      sceneControls && <div class='explorer-scene-controls'>{sceneControls}</div>
    );
  // The layers draw on the flat slice alone.
  const layerChips = !cloud && (
    <LookLayerChips
      {...panelProps}
      onOpenLayer={(kind) =>
        openDrawerControl('look', `[aria-label="${layerNames[kind]} layer"] .explorer-block > summary`)
      }
    />
  );
  const setupShown = tabShown('scene');
  const sceneSetup = overviewScene && (
    <SceneSetup
      scene={overviewScene}
      view={overviewView}
      showPresets={overviewPresets}
      visible={setupShown}
      disabled={busy || controller.replacementPending.value}
      gravity={
        gravityOverview
          ? {
              presets: gravitySetup,
              pullStrength:
                gravityMembers?.mode === 'gravity' ? gravityMembers.settings.forceStrength : undefined,
              changePullStrength: (forceStrength) => {
                if (gravityGroup && gravityMembers?.mode === 'gravity') {
                  void controller.edit([
                    {
                      kind: 'patch-motion',
                      targets: [gravityGroup.id],
                      patch: { memberSettings: { forceStrength } },
                    },
                  ]);
                }
              },
              beginPullStrength: () => controller.beginPropertyGesture('gravity-pull', 'Pull strength'),
              sliceRate: sliceRateOf(document),
              beginSliceRate: () => controller.beginPropertyGesture('gravity-accuracy', 'Motion slice rate'),
              changeSliceRate: (rate) => {
                void controller.edit([{ kind: 'set-slice-rate', rate }]);
              },
            }
          : undefined
      }
      wave={
        waveSetup
          ? {
              overview: waveSetup,
              changeFrequency: (frequency) => {
                if (waveSetup.emitter) {
                  void controller.edit([
                    { kind: 'patch-emitter-frequency', target: waveSetup.emitter.id, frequency },
                  ]);
                }
              },
              changeLoss: (gain) => {
                if (waveSetup.loss) {
                  void controller.edit([
                    { kind: 'patch-scalar-values', targets: [waveSetup.loss.id], patch: { gain } },
                  ]);
                }
              },
              raiseSize: () => {
                if (waveSetup.needed > waveSetup.grid.grid.size && waveSetup.needed <= gridSizeRange.max) {
                  void controller.edit([
                    {
                      kind: 'replace-grid',
                      target: waveSetup.grid.id,
                      grid: { ...waveSetup.grid.grid, size: waveSetup.needed },
                    },
                  ]);
                }
              },
            }
          : undefined
      }
      analytic={
        analyticSetup && {
          overview: analyticSetup,
          selected: workspace.selection.length === 1 ? workspace.selection[0] : undefined,
          edit: (operation) => {
            void controller.edit([operation]);
          },
          begin: (label) => controller.beginPropertyGesture(`analytic-dial:${label}`, label),
        }
      }
      quantum={
        quantumSetup && {
          overview: quantumSetup,
          changeStrength: (strength) => {
            if (quantumSetup.barrier) {
              void controller.edit([quantumSetup.barrier.withGain(strength)]);
            }
          },
        }
      }
      setupGrid={overviewGrid}
      changeGridParameter={(role, value) => {
        if (overviewGrid) {
          void controller.edit([{ kind: 'patch-grid-preset-dial', target: overviewGrid.id, role, value }]);
        }
      }}
      beginGridParameter={(role, label) => controller.beginPropertyGesture(`grid-dial:${role}`, label)}
      setupTarget={overviewScalarGroup}
      memberMotion={
        overviewScalarGroup ? fieldGroupMemberMotion(document.root, overviewScalarGroup.id) : undefined
      }
      readThreshold={
        overviewReading
          ? () =>
              setupShown
                ? readOverviewThreshold(overviewReading)
                : untracked(() => readOverviewThreshold(overviewReading))
          : undefined
      }
      onThreshold={setOverviewThreshold}
      onIntent={handleIntent}
      beginActivity={() => controller.beginPropertyGesture('member-motion', 'Field member motion')}
      endActivity={() => controller.endPropertyGesture()}
    />
  );
  const panels: readonly DrawerTab[] = [
    {
      id: 'objects',
      label: 'Objects',
      icon: 'objects',
      content: (
        <Sources
          held={drawerHeld('objects')}
          controller={controller}
          nodes={nodes}
          replacementPending={controller.replacementPending.value}
          sceneInspector={
            <>
              <ObjectSceneControls {...panelPropsIn('objects')} />
              <MotionPanel
                {...panelPropsIn('objects')}
                beginGesture={() => controller.beginPropertyGesture('member-motion', 'Field member motion')}
                endGesture={() => controller.endPropertyGesture()}
              />
            </>
          }
        />
      ),
    },
    {
      id: 'look',
      label: 'Look',
      icon: 'look',
      count: activeLookLayerCount(panelProps),
      content: (
        <LookPanel
          {...panelPropsIn('look')}
          presetPending={controller.replacementPending.value}
          canRestoreLook={(id) => controller.canRestoreLook(id)}
          globalPresets={globalPresetsFor(requestedViews.filter(({ id }) => selection.includes(id)))}
        />
      ),
    },
    {
      id: 'scene',
      label: 'Physics',
      icon: 'physics',
      content: (
        <>
          {sceneSetup}
          {tilt && tilt.round === undefined && (
            <section class='main-controls mc-group' aria-label='Tilted view'>
              <div class='explorer-scene-setup'>
                {cloud ? (
                  <Numeric
                    label='Electron inside the skin'
                    note='A larger share takes in the thin outer parts of the cloud'
                    value={cloud.share}
                    min={cloudShareRange.min}
                    max={cloudShareRange.max}
                    slider
                    readout={percent}
                    change={(share) => controller.changeTilt(() => ({ cloud: { ...cloud, share } }))}
                  />
                ) : (
                  <Numeric
                    label='Tilted height'
                    note='1 is the exaggeration this scene opens with'
                    value={tilt.height}
                    min={tiltHeightRange.min}
                    max={tiltHeightRange.max}
                    slider
                    change={(height) => controller.changeTilt(() => ({ height }))}
                  />
                )}
              </div>
            </section>
          )}
          <SceneLookControls
            workspace={workspace}
            onIntent={handleIntent}
            canMutate={controller.canMutate}
            mutateStatus={controller.mutateStatus.value}
            mutateAmount={controller.mutateAmount.value}
            busy={busy}
          />
          <section class='main-controls mc-group' aria-label='Recipes'>
            <h3>Recipes</h3>
            {/* Every edit is an intent: read here, it does not render the whole explorer once more. */}
            <Live>
              {() => (
                <RecipeOpen
                  onReplace={replaceSetup}
                  onError={(error) => {
                    recipeOpenError.value = error;
                  }}
                  replacementRevision={recipeReplacementRevision}
                  disabled={!controller.available.value}
                />
              )}
            </Live>
            <RecipeActions
              getSnapshot={() => controller.snapshotForRecipe()}
              finishPaint={() => controller.finishPaint()}
              onError={(message) => {
                recipeError.value = message;
              }}
              disabled={busy}
            />
          </section>
        </>
      ),
    },
    {
      id: 'xray',
      label: 'Measure',
      icon: 'measure',
      count: shown.xray ? 1 : 0,
      content: (
        <>
          <ThresholdDock {...panelPropsIn('xray')} />
          <section class='explorer-panel main-controls mc-switches' aria-label='X-ray'>
            <h2>X-ray</h2>
            {check(
              'Show X-ray over the art',
              shown.xray === true,
              (value) => handleIntent({ kind: 'xray', views: selection, value }),
              busy || (!shown.xray && !viewThresholdQuantity(shown, controller.outputAvailable)),
              viewThresholdQuantity(shown, controller.outputAvailable)
                ? 'Lays the analysis grid, points, values and marching-squares line over the picture.'
                : 'X-ray needs a scalar threshold quantity.',
            )}
            {check(
              'Fix grid to zoom 1 area',
              shown.fixedGrid === true,
              (value) => handleIntent({ kind: 'fixed-grid', views: selection, value }),
              busy,
            )}
            <FieldHistogram {...panelPropsIn('xray')} />
            <Live shown={tabShown('xray')}>
              {() => (
                <PointContributions
                  contributions={workspace.probes.point ? controller.pointContributions.value : null}
                  sources={nodes}
                  poses={published?.poses}
                  unit={controller.outputUnits(
                    views.find((view) => view.id === workspace.probes.point?.view)?.subject,
                  )}
                />
              )}
            </Live>
            <SplitViewControls
              views={workspace.viewState.views}
              selected={selection}
              layout={layout.layout}
              onLayout={layout.show}
              busy={busy || controller.replacementPending.value}
              onIntent={handleIntent}
            />
          </section>
          <FieldPanel {...panelPropsIn('xray')} />
          <section class='explorer-panel main-controls mc-switches' aria-label='Cell inspector'>
            <h2>Cell inspector</h2>
            <DrawerHelp topic='marching squares'>
              <p>
                Marching squares compares the four corner values with the threshold and connects the crossings
                on the cell’s edges. Turn on Cell diagram and choose a cell with Inspect to see its crossings.
              </p>
            </DrawerHelp>
            {check(
              'Cell diagram',
              workspace.diagram,
              (value) => handleIntent({ kind: 'diagram', value }),
              busy,
            )}
            <Live shown={tabShown('xray')}>
              {() => {
                const cell = controller.cell.value;
                return (
                  <>
                    {workspace.diagram && (
                      <CellDiagram cell={cell} unit={controller.outputUnits(cell?.output)} />
                    )}
                    {cell ? (
                      <div>
                        <p>
                          {`View ${viewLetter(
                            Math.max(
                              0,
                              views.findIndex(
                                (view) => view.id === acceptedWorkspace.viewState.inspectedCell?.view,
                              ),
                            ),
                          )}`}{' '}
                          · {nodes.find((node) => node.id === cell.output.object)?.name ?? cell.output.object}
                        </p>
                        {cell.observation.available ? (
                          <>
                            <p>
                              Cell {cell.cell.join(', ')} · case {cell.observation.code}
                              {' · threshold '}
                              {formatSampleValue(cell.threshold, controller.outputUnits(cell.output))}
                            </p>
                            <p>
                              {cell.observation.corners
                                ?.map((corner) =>
                                  formatSampleValue(corner, controller.outputUnits(cell.output)),
                                )
                                .join(' · ')}
                            </p>
                            <p>{cell.observation.segmentCount} marching-squares segments</p>
                          </>
                        ) : (
                          <p>
                            Cell {cell.cell.join(', ')}{' '}
                            {cell.observation.offScreen ? 'is off-screen' : 'has no value here'}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p>Select a cell.</p>
                    )}
                  </>
                );
              }}
            </Live>
            <fieldset class='explorer-probe-fieldset' disabled={controller.replacementPending.value}>
              <Live shown={tabShown('xray')}>
                {() => (
                  <FieldProbePanel
                    probes={workspace.probes}
                    outputOf={(view, role) => {
                      const pane = views.find((candidate) => candidate.id === view);
                      return (
                        (role === 'line'
                          ? lineProbeQuantity(workspace, controller.outputAvailable)
                          : pane && drawnNumericReadings(pane, controller.outputAvailable)[0]) ??
                        pane?.subject
                      );
                    }}
                    readingsOf={(view) => {
                      const pane = views.find((candidate) => candidate.id === view);
                      return pane ? drawnNumericReadings(pane, controller.outputAvailable) : [];
                    }}
                    labelOf={(ref) => quantityLabel(panelProps.outputs, ref, ref)}
                    pointReadings={controller.pointReadings.value}
                    unitsOf={(ref) => controller.outputUnits(ref)}
                    outputDistanceAccuracy={(ref) => controller.outputDistanceAccuracy(ref)}
                    sliceOf={(ref) => outputSliceCaption(controller.document.value.root, ref.object)}
                    phaseUnavailableNoteOf={phaseUnavailableNoteOf}
                    pointReading={controller.pointReading.value}
                    lineReading={controller.lineReading.value}
                    lineHistory={controller.lineHistory.value}
                    readLineKymographScale={readLineProbeScale}
                    lineKymographLine={controller.lineReading.value?.line}
                    pointHistory={controller.pointHistory.value}
                    currentGeneration={controller.committed.value?.generation ?? null}
                    canCapture={controller.canCaptureProbes}
                    canCaptureLoop={controller.canCaptureLoop}
                    onPointChange={(point) =>
                      controller.setProbes({ ...controller.workspace.value.probes, point })
                    }
                    onLineChange={(line) =>
                      controller.setProbes({ ...controller.workspace.value.probes, line })
                    }
                    onRecordingChange={(recording) =>
                      controller.setProbes({ ...controller.workspace.value.probes, recording })
                    }
                    onCapture={() => controller.captureProbes()}
                    onClear={() => controller.clearProbes()}
                  />
                )}
              </Live>
            </fieldset>
          </section>
        </>
      ),
    },
    {
      id: 'engine',
      label: 'Engine',
      icon: 'engine',
      content: (
        <>
          {/* Read even while hidden: its status says when the scene is ready. */}
          <Live>
            {() => (
              <DiagnosticsReadout
                diagnostics={{
                  fps: controller.fps.value,
                  timings:
                    controller.updateMs.value !== null
                      ? `${formatSampleValue(controller.updateMs.value)} ms/update${
                          controller.valueLabelCapture.value
                            ? ` · values t=${formatSampleValue(controller.valueLabelCapture.value.time)}`
                            : ''
                        }`
                      : undefined,
                  status: controller.status.value,
                }}
              />
            )}
          </Live>
          <QualityPanel
            held={drawerHeld('engine')}
            controller={controller}
            nodes={nodes}
            disabled={busy || controller.replacementPending.value}
          />
          <DisplayControls
            display={controller.display.value}
            onChange={(display) => controller.setDisplay(display)}
          />
          <FastForwardControls
            settings={controller.fastForward.value}
            onChange={(settings) => controller.setFastForward(settings)}
          />
          <section class='explorer-panel' aria-label='Engine diagnostics'>
            <h2>Engine diagnostics</h2>
            <Live shown={tabShown('engine')}>
              {() => (
                <RuntimeDiagnostics
                  value={controller.committed.value?.diagnostics}
                  output={controller.output.value}
                  drawMs={controller.drawMs.value}
                  average={{ updateMs: controller.updateMs.value, stages: controller.stageMs.value }}
                  readback={controller.lastReadback}
                  gpu={{
                    supported: controller.gpuTimingSupported.value,
                    withheld: controller.gpuTimingWithheld.value,
                    enabled: controller.gpuProfiling.value,
                    passes: [...controller.gpuPassTimings.value].map(([label, pass]) => ({
                      label,
                      milliseconds: pass.milliseconds,
                      sequence: pass.sequence,
                      time: pass.stamp.time,
                    })),
                    status: controller.gpuTimingStatus.value,
                    onToggle: (enabled) => controller.setGpuProfiling(enabled),
                  }}
                />
              )}
            </Live>
          </section>
        </>
      ),
    },
  ];

  const tabs = panels.map((item) => ({
    ...item,
    content: <Held held={drawerHeld(item.id)}>{item.content}</Held>,
  }));

  const opening = controller.openingCamera.value;
  const cameraMoved =
    !!opening &&
    !controller.replacementPending.value &&
    (Math.abs(workspace.camera.zoom / opening.zoom - 1) > 1e-6 ||
      Math.hypot(workspace.camera.x - opening.x, workspace.camera.y - opening.y) > 1e-6);

  return startupUnavailable.value ? (
    <WebGpuRequired />
  ) : (
    <ExplorerShell
      stageRef={fieldStage}
      stage={
        <>
          <div
            key={revision}
            class='explorer-view-grid'
            data-layout={
              views.length > 1 ? (typeof layout.layout === 'number' ? 'single' : layout.layout) : undefined
            }
            data-wipe-edge={wipeEdge || undefined}
            style={{
              '--view-columns': gridShape.columns,
              '--view-rows': gridShape.rows,
              '--wipe-divider': layout.divider,
              background: emptyStage ? emptyStageBackground : undefined,
            }}
          >
            {(!recovery ? views : []).map((view, index) => {
              const span = wipeSpans?.[index];
              const letter = viewLetter(index);
              const awaitingDraw = layout.awaiting.has(view.id);
              const covered =
                awaitingDraw ||
                (wipeEdge === 'start' ? index === 0 : wipeEdge === 'end' ? index === 1 : false);
              return (
                <div
                  key={view.id}
                  class='explorer-view-cell'
                  data-empty-field={(emptyStage && usesEmptyStageBackground(view)) || undefined}
                  data-awaiting-draw={awaitingDraw || undefined}
                  data-shown={layout.layout === view.id || undefined}
                  data-stage-top={
                    wiping || typeof layout.layout === 'number' || index < gridShape.columns || undefined
                  }
                  data-wipe-side={wiping ? (index === 0 ? 'left' : 'right') : undefined}
                  inert={covered || undefined}
                  data-selected={views.length > 1 && selection.includes(view.id) ? '' : undefined}
                  style={
                    span && {
                      '--pane-tag-x': `${(span.minX + span.maxX) / 2}px`,
                      '--pane-tag-right': `${span.maxX}px`,
                    }
                  }
                >
                  <CanvasStage
                    canvas={viewCanvas(view.id)}
                    controller={controller}
                    spatialGestureOwner={spatialGestureOwner}
                    adjustmentQueue={adjustmentQueue}
                    surface={view.id}
                    loopDraft={loopDraft}
                    probePaneVisible={!covered && (!span || span.maxX > span.minX)}
                    objects={nodes}
                    primary={view.id === shownViewId}
                    overview={cardBody}
                    badges={tabShown('objects')}
                    onOpenObjects={() => openDrawerControl('objects', 'input[aria-label="Source name"]')}
                    label={views.length > 1 ? `Field canvas ${viewLetter(index)}` : 'Field canvas'}
                    wipe={
                      span && {
                        ...span,
                        letter,
                        onDropBehindWipe: () => flash(`Drop at the centre of View ${letter}`),
                        onFocusCovered: () => dividerButton.current?.focus({ preventScroll: true }),
                      }
                    }
                    tag={
                      views.length > 1 &&
                      !covered &&
                      (!span || span.maxX - span.minX >= 36) && (
                        <SideTag
                          controller={controller}
                          surface={view.id}
                          letter={letter}
                          selection={selection}
                          onSelect={(next) => controller.selectViews(next)}
                        />
                      )
                    }
                  />
                  {view.id === shownViewId && <SlotPeek store={slots} />}
                </div>
              );
            })}
            {!recovery && wiping && (
              <WipeDivider
                divider={layout.divider}
                change={layout.setDivider}
                button={dividerButton}
                onTrackResize={measureWipeTrack}
              />
            )}
            {!recovery && (
              <canvas
                class='explorer-morph'
                aria-hidden='true'
                ref={(overlay) => {
                  controller.morphOverlay = overlay ?? undefined;
                }}
              />
            )}
          </div>
          {emptyStage && !controller.replacementPending.value && (
            <section class='explorer-empty-stage' aria-label='Empty stage'>
              <div class='explorer-empty-stage-content main-controls'>
                <div role='status'>
                  <h2>Nothing here yet</h2>
                  <p>Add an object, then click the stage to place it.</p>
                </div>
                <div class='mc-buttons'>
                  <button type='button' onClick={openEmptyStageAdd}>
                    + Add
                  </button>
                  <button type='button' onClick={openSceneBrowser}>
                    All scenes
                  </button>
                </div>
              </div>
            </section>
          )}
          {recovery && (
            <section class='explorer-empty-stage explorer-renderer-loss' aria-label='Graphics device lost'>
              <div class='explorer-empty-stage-content main-controls'>
                <div role='status'>
                  <h2>The graphics device was lost</h2>
                  <p>Your setup is safe. Restart to run it again from the beginning.</p>
                  {restartState.value === 'failed' && (
                    <p>The renderer could not restart. You can try again.</p>
                  )}
                </div>
                <button
                  ref={restartButton}
                  type='button'
                  onClick={restart}
                  disabled={restartState.value === 'starting'}
                >
                  {restartState.value === 'starting' ? 'Restarting…' : 'Restart the renderer'}
                </button>
              </div>
            </section>
          )}
        </>
      }
      alerts={
        <>
          {preparing && (
            <ScenePreparation workspace={preparing} morphSeconds={controller.display.value.morphSeconds} />
          )}
          <GridHaltNotice
            nodes={nodes}
            halted={controller.haltedGrids.value}
            onRestart={(id) => controller.restartGrid(id)}
          />
          {!recovery && controller.error.value && (
            <p
              role='alert'
              class='explorer-error'
              data-grid-size-refusal={controller.gridSizeRefusal.value ? '' : undefined}
            >
              {controller.error.value}
              {controller.gridSizeRefusal.value && ` Kept size ${controller.gridSizeRefusal.value.keptSize}.`}
            </p>
          )}
          {recipeError.value && (
            <p role='alert' class='explorer-error'>
              {recipeError.value}
            </p>
          )}
          {recipeOpenError.value && (
            <RecipeRefusal
              key={`${recipeOpenError.value.outdated}:${recipeOpenError.value.detail}`}
              error={recipeOpenError.value}
              browseScenes={() => {
                recipeOpenError.value = null;
                openSceneBrowser();
              }}
            />
          )}
        </>
      }
      scene={scenePresetId ?? ''}
      title={
        <SceneTitle
          browseButton={browseButton}
          onBrowse={openSceneBrowser}
          onShare={() => void share()}
          shareDisabled={busy}
          scene={sceneName}
        />
      }
      card={sceneCard}
      cardOpen={cardOpen.value}
      cardRef={setCardBody}
      onToggleCard={toggleCard}
      toolbar={
        <ToolStrip
          workspace={workspace}
          onIntent={handleIntent}
          toolAvailability={toolReason}
          toolFix={toolFix}
          paintable={!!paintedField}
          busy={busy}
        >
          {openingTilt && (
            <button
              type='button'
              aria-pressed={!!workspace.camera.tilt}
              disabled={busy || (!tilt && !!cloudMissing)}
              title={
                tilt
                  ? 'Back to flat (or double-click an empty spot)'
                  : (cloudMissing ??
                    `See ${openingTilt.cloud ? 'the electron cloud in the round' : openingTilt.round !== undefined ? 'the scene in the round' : 'the picture as a relief'}. Turn it with the right mouse button.`)
              }
              onClick={() => controller.setTilted(!workspace.camera.tilt)}
            >
              Tilt
            </button>
          )}
          <AddView
            busy={busy || controller.replacementPending.value}
            tool={workspace.tool}
            comparePairs={() => controller.comparePairs()}
            onCompare={(id) => {
              if (!controller.applyComparePair(id)) {
                return false;
              }
              layout.show('grid');
              return true;
            }}
            onIntent={handleIntent}
          />
          {train && layerChips}
        </ToolStrip>
      }
      toolRows={
        <>
          {views.length > 1 && (
            <div class='main-controls explorer-view-bar'>
              <ViewSelector
                views={workspace.viewState.views}
                selected={selection}
                onSelect={(next) => controller.selectViews(next)}
              />
              <RemoveView
                views={workspace.viewState.views}
                selected={selection}
                busy={busy || controller.replacementPending.value}
                onIntent={handleIntent}
              />
              <StageLayoutActions
                count={views.length}
                layout={layout.layout}
                show={layout.show}
                full={() => flash(`Showing ${layout.cycle()}`)}
                busy={busy}
              />
            </div>
          )}
          <ToolOptions
            workspace={workspace}
            onIntent={handleIntent}
            busy={busy}
            paintName={controller.paintSubject.value?.name}
          />
          {controller.soloName.value !== null && (
            <span class='explorer-solo-chip' role='status'>
              Solo: {controller.soloName.value}
            </span>
          )}
        </>
      }
      transport={
        <Transport
          workspace={workspace}
          busy={busy}
          undo={{ available: controller.canUndo, label: controller.undoLabel, run: undo }}
          redo={{ available: controller.canRedo, label: controller.redoLabel, run: redo }}
          onIntent={handleIntent}
        />
      }
      strip={
        <PlaybackStrip
          tight={!!train}
          workspace={workspace}
          time={clock}
          fps={controller.fps}
          reachedSpeed={reachedSpeed}
          slowedTo={controller.slowedTo}
          boost={{
            speed: controller.boost.value,
            press: () => controller.boostPress(),
            release: () => controller.boostRelease(),
            cancel: () => controller.boostCancel(),
          }}
          busy={busy}
          onIntent={handleIntent}
        >
          <SoundSwitch sound={sound} />
          {!train && !petrol && layerChips}
        </PlaybackStrip>
      }
      deskHead={
        train ? (
          <SteamHead key={train.id} controller={controller} grid={train} />
        ) : (
          petrol && <PetrolDesk key={petrol.id} controller={controller} grid={petrol} />
        )
      }
      desk={
        train && (
          <SteamDesk
            key={train.id}
            controller={controller}
            grid={train}
            shown={overviewView.look.frame?.skinView}
            views={overviewPresets.map(({ key, label, look }) => ({
              name: label,
              heat: look.frame?.skinView === 'heat',
              pick: () => handleIntent({ kind: 'show-preset', id: key, views: [overviewView.id] }),
            }))}
          />
        )
      }
      aboveStrip={
        cameraMoved && (
          <button type='button' class='explorer-full-view' onClick={() => controller.showOpeningView()}>
            Back to full view
          </button>
        )
      }
      legend={
        <>
          <MarkerKey
            {...panelProps}
            sourceMarks={
              branch && (workspace.tool === 'edit' || tabShown('objects'))
                ? sourceMarkTypes(document, published ?? undefined, branch.id)
                : undefined
            }
          />
          {wiping
            ? views.map((view, index) =>
                (wipeEdge === 'start' && index === 0) || (wipeEdge === 'end' && index === 1)
                  ? null
                  : legendFor(view, viewLetter(index)),
              )
            : legendFor(shown, gridLegendIndex >= 0 ? viewLetter(gridLegendIndex) : undefined)}
        </>
      }
      tabs={tabs}
      tab={tab.value}
      collapsed={drawerCollapsed}
      zen={zen.value}
      onToggleZen={toggleZen}
      onTab={navigation.choose}
      navigation={navigation.drawer}
      scope={
        <span aria-label='Settings scope'>
          {tab.value === 'scene' || tab.value === 'objects'
            ? '◎ Scene'
            : tab.value === 'engine'
              ? 'Views · ◎ Scene · ⚙ Browser'
              : selectedViews(workspace, selection)
                  .map(({ id }) => viewLetter(workspace.viewState.views.findIndex((view) => view.id === id)))
                  .join(' + ')}
        </span>
      }
      toast={toast}
      overlay={
        sceneBrowserOpen.value ? (
          <SceneBrowser
            scenes={mainSceneCatalog}
            badges={sceneBadges.value}
            active={provenance.kind === 'preset' ? provenance.id : undefined}
            keepLook={workspace.keepCurrentLook}
            setKeepLook={(value) => handleIntent({ kind: 'keep-look', value })}
            close={() => closeSceneBrowser('opener')}
            openScene={(id) => {
              handleIntent({ kind: 'scene', id });
              closeSceneBrowser('field');
            }}
            detail={(id) => <SceneOpenDetails id={id} keepLook={workspace.keepCurrentLook} />}
            setups={(browseScenes) => (
              <>
                <section class='scene-browser-setup-group'>
                  <h4>Session slots</h4>
                  <p>Reloading clears these slots. Slot 0 returns to the previous scene.</p>
                  <SlotStrip store={slots} />
                </section>
                <section class='scene-browser-setup-group'>
                  <h4>Saved recipes</h4>
                  <p>
                    To keep a setup, use <strong>Share</strong> beside All scenes, or{' '}
                    <strong>Save JSON</strong> under <strong>Physics › Recipes</strong>.
                  </p>
                  <RecipeOpen
                    allowPaste
                    onReplace={(document, next) => {
                      replaceSetup(document, next);
                      closeSceneBrowser('field');
                    }}
                    onError={(error) => {
                      sceneBrowserError.value = error;
                    }}
                    replacementRevision={recipeReplacementRevision}
                    disabled={busy}
                  />
                  {sceneBrowserError.value && (
                    <RecipeRefusal
                      key={`${sceneBrowserError.value.outdated}:${sceneBrowserError.value.detail}`}
                      error={sceneBrowserError.value}
                      browseScenes={() => {
                        sceneBrowserError.value = null;
                        browseScenes();
                      }}
                    />
                  )}
                </section>
              </>
            )}
          />
        ) : (
          helpOpen.value && <ShortcutSheet onClose={() => (helpOpen.value = false)} />
        )
      }
    />
  );
}

function SceneOpenDetails({ id, keepLook }: { id: string; keepLook: boolean }) {
  const details = useMemo(() => {
    const recipe = initialMainRecipe(id);
    const views = recipe.workspace.viewState.views;
    const outputs = outputChoices(descendants(recipe.document.root));
    return {
      recipe,
      outputs: views.map(({ subject }) => quantityLabel(outputs, subject, undefined)),
    };
  }, [id]);
  const setsViews = sceneReplacesViewLayout(details.recipe, keepLook);
  return (
    <dl class='scene-browser-details'>
      <dt>Opens with</dt>
      <dd>{`Shows ${(setsViews ? details.outputs : details.outputs.slice(0, 1)).join(', ')}.`}</dd>
      <dt>Look</dt>
      <dd>
        {keepLook
          ? 'Keeps your current Looks and view count.'
          : setsViews
            ? `Opens the scene’s ${details.outputs.length} views with their Looks.`
            : 'Gives the first view the scene’s recommended Look.'}
      </dd>
      <dt>Your views</dt>
      <dd>{setsViews ? 'Replaced by the scene’s views.' : 'Keeps the views you set up.'}</dd>
    </dl>
  );
}

/** The page's start: opens what the address names before anything is drawn, so no other scene shows first. */
export async function startMainExplorer(element: HTMLElement) {
  const start = (opened: Parameters<typeof mountMainExplorer>[3]) =>
    mountMainExplorer(element, undefined, undefined, opened);
  const refuse = (cause: unknown) => start({ refused: openError(cause, 'start') });
  let setup: RecipeSnapshot | undefined;
  try {
    setup = (await openAddressHash(window.location.hash)) ?? undefined;
  } catch (cause) {
    return refuse(cause);
  }
  const app = start({ setup });
  if (setup) {
    try {
      await app.controller.ready;
    } catch (cause) {
      // A setup this device refuses would otherwise leave a dead page, on every reload.
      if (!isWebGpuUnavailableStartup(cause)) {
        app.dispose();
        return refuse(cause);
      }
    }
  }
  return app;
}

/** The eventual index entry uses this mount; integration tests exercise the same controller and UI. */
export function mountMainExplorer(
  element: HTMLElement,
  initial?: ReturnType<typeof initialMainRecipe>,
  displayStorage?: DisplayStorage,
  /** What the page's address opened: its setup, or why it was refused. */
  opened?: Readonly<{ setup?: RecipeSnapshot; refused?: RecipeOpenError }>,
) {
  const createRenderer = (
    setup: ReturnType<typeof initialMainRecipe> | RendererRecoverySetup,
    revision: number,
  ): MountedRenderer => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 320;
    canvas.setAttribute('aria-label', 'Rendered field');
    return { controller: new MainController(canvas, setup, displayStorage), canvas, revision };
  };
  const renderer = signal(createRenderer(initial ?? opened?.setup ?? initialMainRecipe(), 0));
  const restartState = signal<RendererRestart>('idle');
  const lifetime = new AbortController();
  let disposed = false;
  let candidate: MountedRenderer | undefined;
  const restart = async () => {
    const retired = renderer.peek();
    const recovery = retired.controller.rendererRecovery.peek();
    if (disposed || !recovery || restartState.peek() === 'starting') {
      return;
    }
    restartState.value = 'starting';
    try {
      const setup = await recovery;
      if (disposed) {
        return;
      }
      const next = (candidate = createRenderer(setup, retired.revision + 1));
      await next.controller.ready;
      if (!disposed) {
        // A WebGPU device can initialize while the visible page's frame scheduler is stalled.
        await waitForRendererFrame(lifetime.signal);
      }
      if (disposed) {
        return;
      }
      if (!next.controller.available.peek()) {
        throw Error('The replacement renderer was lost before it could start');
      }
      retired.controller.dispose();
      renderer.value = next;
      candidate = undefined;
      restartState.value = 'idle';
    } catch {
      candidate?.controller.dispose();
      candidate = undefined;
      if (!disposed) {
        restartState.value = 'failed';
      }
    }
  };
  render(
    <MainExplorer
      renderer={renderer}
      restart={restart}
      restartState={restartState}
      locationNavigation={initial === undefined}
      refused={opened?.refused ?? null}
    />,
    element,
  );
  return {
    get controller() {
      return renderer.peek().controller;
    },
    dispose() {
      disposed = true;
      lifetime.abort();
      candidate?.controller.dispose();
      candidate = undefined;
      // Stop the session first: it unconfigures the canvas, which must still be in the document then.
      renderer.peek().controller.dispose();
      render(null, element);
    },
  };
}
