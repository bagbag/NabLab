import { stormGround, stormMetres as metres, stormMicrophone } from '../model/growth-scenes';
import type { SceneSounding, ThunderRecipe } from '../model/scene-hearing';
import type { SpaceBolt } from '../model/space-bolt';
import { nearest, type Strike, type StrikePiece } from '../model/strike';
import { listenerHeight, thunderSoundSpeed } from '../model/thunder-scene';
import type { ViewPoint } from '../model/view-transform';
import type { GridAdapter } from './grid-webgpu';

const heardSeconds = 16;

/** The thunder of a bolt at a place of the world, by how far each part of the struck path is, also towards or away from the eye. */
function heardAt({ path }: SpaceBolt, strokes: Strike['strokes'], { x, y }: ViewPoint): ThunderRecipe {
  const own = metres * (x - 0.5),
    side = path.at(-1)![0] < own ? -1 : 1,
    // Struck itself, it would hear nothing any more.
    points = path.map(
      ([right, high, away]) => [own + side * Math.max(nearest, Math.hypot(right - own, away)), high] as const,
    );
  return {
    kind: 'thunder',
    places: {
      soundSpeed: thunderSoundSpeed,
      strike: {
        pieces: points.slice(1).map((to, k): StrikePiece => ({
          from: points[k],
          to,
          energy: 1,
          born: 0,
          way: 0,
          after: 0,
          inside: false,
        })),
        strokes,
      },
      mountains: [],
      listener: [own, Math.max(listenerHeight, metres * (stormGround - y))],
    },
  };
}

/** Listens to the bolts of the Lightning strike scene at its microphone: each thunders once, from the way it took. */
export function createStrikeEar() {
  let of: GridAdapter | undefined,
    sounds: readonly (SceneSounding<ThunderRecipe> & Readonly<{ same: object }>)[] = [],
    microphone: ViewPoint = stormMicrophone,
    last = 0;
  /** `place` is where in the world the microphone hangs. */
  return (grid: GridAdapter, place: ViewPoint = stormMicrophone) => {
    const { since, bolt } = grid,
      shown = bolt?.shown;
    if (place.x !== microphone.x || place.y !== microphone.y) {
      microphone = place;
      sounds = sounds.map((sound) => ({
        ...sound,
        of: heardAt(sound.same as SpaceBolt, sound.of.places.strike.strokes, place),
      }));
    }
    if (grid !== of || since < last) {
      of = grid;
      sounds = [];
    }
    last = since;
    if (shown && since >= shown.lands && sounds.at(-1)?.same !== shown.bolt) {
      const // It strikes again down the same way as growth_stroke in the shader draws it.
        [more, late] = [0.61803, 0.75488].map((share) => ((shown.round + 1) * share) % 1),
        gentle = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
        again = gentle ? 0 : Math.floor(3 * more),
        strokes = Array.from(
          { length: 1 + again },
          (_, k) => [k * (0.25 + 0.15 * late), k ? 0.5 : 1] as const,
        );
      sounds = [
        ...sounds.filter((sound) => since - sound.at < heardSeconds),
        { at: shown.lands, of: heardAt(shown.bolt, strokes, microphone), same: shown.bolt },
      ];
    }
    return sounds;
  };
}
