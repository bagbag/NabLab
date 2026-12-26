import { batch, effect, untracked } from '@preact/signals';

import { sameCompositionValue } from '../composition';
import type { FieldDocument } from '../model/field-document';
import type { MainWorkspace } from '../model/field-workspace';
import { createRecipeFragment, decodeExplorerRecipeFragment } from '../model/recipe-link';
import { initialMainRecipe, sceneOpening, type MainController } from './main-controller';
import { mainSceneCatalog } from './main-controls';
import type { RecipeSnapshot } from './recipe-actions';

/** The seed of an address that names none. */
const plainSeed = 17;

/** What picking the scene on a fresh page gives. */
function freshScene(id: string, seed: number): RecipeSnapshot {
  const { document, workspace } = initialMainRecipe();
  return sceneOpening(id, seed, document, workspace);
}

/** A setup without what is not worth a long address: what runs, what is picked up, and the dice's number. */
function authored({ document, workspace }: RecipeSnapshot) {
  const { tool: _tool, selection: _selection, playback, viewState, ...rest } = workspace;
  const { playing: _playing, ...pace } = playback;
  return { document, workspace: { ...rest, playback: pace, views: viewState.views } };
}

/** As a recipe carries it, so that a key holding undefined is no difference. */
const carried = (setup: RecipeSnapshot): unknown => JSON.parse(JSON.stringify(authored(setup)));
const sameSetup = (a: RecipeSnapshot, b: RecipeSnapshot) => sameCompositionValue(carried(a), carried(b));

/** `#id` for a catalogue scene as it opens (`#id:seed` where the dice changed it), else null. */
function sceneHash(setup: RecipeSnapshot): string | null {
  const { provenance } = setup.workspace.viewState;
  if (provenance.kind !== 'preset') {
    return null;
  }
  const { id, seed } = provenance;
  const fresh = freshScene(id, seed);
  if (!sameSetup(setup, fresh)) {
    return null;
  }
  return seed === plainSeed || sameSetup(fresh, freshScene(id, plainSeed)) ? `#${id}` : `#${id}:${seed}`;
}

/** The hash of a link to a setup. Throws for a recipe too long for one. */
export async function linkHash(setup: RecipeSnapshot): Promise<string> {
  return sceneHash(setup) ?? createRecipeFragment(setup.document, setup.workspace);
}

/** What the address bar shows: the link, or the scene's own address where the recipe does not fit one. */
function addressOf(setup: RecipeSnapshot): Promise<string> {
  return linkHash(setup).catch(() => {
    const { provenance } = setup.workspace.viewState;
    return provenance.kind === 'preset' ? `#${provenance.id}` : '';
  });
}

const sceneOf = ({ workspace: { viewState } }: RecipeSnapshot) =>
  viewState.provenance.kind === 'preset' ? viewState.provenance.id : '';

/** How long the setup has to rest before the address follows. */
const restMs = 500;

/**
 * Keeps the page's address on what is open: another scene adds a history entry, any other change rewrites the
 * current one after a rest, and Back, Forward or a typed address open what they name.
 */
export class SceneAddress {
  /** The scene of the current history entry. */
  private scene: string | undefined;
  private controller: MainController | undefined;
  private resting: RecipeSnapshot | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writes = Promise.resolve();
  /** Counts navigations; what was asked for before one is dropped. */
  private visit = 0;
  private arriving = false;

  constructor(private readonly refuse: (cause: unknown) => void) {}

  follow(controller: MainController): () => void {
    this.controller = controller;
    const stop = effect(() => {
      // Read what a change of setup writes, then wait for a replacement to land.
      void controller.document.value;
      void controller.workspace.value;
      if (controller.available.value && !controller.replacementPending.value) {
        untracked(() => this.changed(controller.snapshotForRecipe()));
      }
    });
    const navigate = () => void this.navigate();
    window.addEventListener('popstate', navigate);
    return () => {
      stop();
      window.removeEventListener('popstate', navigate);
      clearTimeout(this.timer);
    };
  }

  private changed(setup: RecipeSnapshot) {
    const scene = sceneOf(setup),
      another = !this.arriving && this.scene !== undefined && scene !== this.scene;
    this.arriving = false;
    this.scene = scene;
    if (another) {
      // The entry being left takes its last changes first.
      this.flush();
      this.write(setup, 'pushState');
      return;
    }
    clearTimeout(this.timer);
    this.resting = setup;
    this.timer = setTimeout(() => this.flush(), restMs);
  }

  private flush() {
    clearTimeout(this.timer);
    if (this.resting) {
      this.write(this.resting, 'replaceState');
      this.resting = undefined;
    }
  }

  private write(setup: RecipeSnapshot, how: 'pushState' | 'replaceState') {
    const visit = this.visit;
    this.writes = this.writes.then(async () => {
      const hash = await addressOf(setup);
      const { pathname, search, hash: shown } = window.location;
      // The start scene keeps the bare address until something is changed.
      const bare = how === 'replaceState' && !shown && hash === '#droplets';
      if (visit === this.visit && hash !== shown && !bare) {
        window.history[how](window.history.state, '', pathname + search + hash);
      }
    });
  }

  private async navigate() {
    const visit = ++this.visit;
    clearTimeout(this.timer);
    this.resting = undefined;
    try {
      const setup = (await openAddressHash(window.location.hash)) ?? initialMainRecipe();
      const controller = this.controller;
      // A stroke under way ends first, so that what follows is the arrival.
      if (controller && (await controller.finishPaint()) && visit === this.visit) {
        this.refuse(null);
        batch(() => {
          this.arriving = true;
          void controller.openAddress(setup.document, { ...setup.workspace, tool: 'pan' });
        });
      }
    } catch (cause) {
      if (visit === this.visit && this.controller) {
        this.refuse(cause);
        this.write(this.controller.snapshotForRecipe(), 'replaceState');
      }
    }
  }
}

/** The setup an address names; null for none. Throws on an address that names nothing NabLab can open. */
export async function openAddressHash(
  hash: string,
): Promise<Readonly<{ document: FieldDocument; workspace: MainWorkspace }> | null> {
  if (hash === '' || hash === '#') {
    return null;
  }
  const recipe = await decodeExplorerRecipeFragment(hash);
  if (recipe) {
    return recipe;
  }
  const [, id, seed = String(plainSeed)] = /^#([a-z0-9-]+)(?::(\d{1,10}))?$/.exec(hash) ?? [];
  if (!mainSceneCatalog.some((scene) => scene.id === id) || Number(seed) > 0xffffffff) {
    throw new Error(`There is no scene at “${hash.slice(0, 40)}”.`);
  }
  return freshScene(id, Number(seed));
}
