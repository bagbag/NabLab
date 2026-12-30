import { useEffect, useRef } from 'preact/hooks';

import type { GridFieldObject } from '../model/field-document';
import { ownCoal, steamHands, type SteamReading } from '../model/steam-scene';
import type { MainController } from './main-controller';

export type SteamHand = (typeof steamHands)[number]['key'] | 'coal';
const ownOf = (key: SteamHand) => steamHands.find((hand) => hand.key === key)?.own ?? ownCoal;

/** What hands do on the locomotive, at the desk or on the engine itself: whoever takes hold of something has it. */
export function useSteamHands(controller: MainController, grid: GridFieldObject, reading: SteamReading) {
  const owner = useRef({}).current,
    pulling = useRef(false),
    { params } = grid.grid,
    set = (values: Readonly<Record<string, number>>, key: string) =>
      void controller
        .edit(
          Object.entries(values).map(([parameter, value]) => ({
            kind: 'patch-grid-parameter' as const,
            target: grid.id,
            parameter,
            value,
          })),
          `steam-${grid.id}-${key}`,
        )
        .catch(() => {
          // The controller reports edit refusal with the rest of the scene's errors.
        }),
    begin = (key: string, label: string) => controller.beginPropertyGesture(`steam-${key}`, label, owner),
    end = () => controller.endPropertyGesture(owner),
    mine = (key: SteamHand) => !!params[ownOf(key)],
    now = (key: SteamHand): number =>
      key === 'coal' ? (mine(key) ? params.stoker : reading.stoker) : mine(key) ? params[key] : reading[key],
    /** Takes it and moves it. */
    move = (key: SteamHand, value: number) =>
      set({ [ownOf(key)]: 1, [key === 'coal' ? 'stoker' : key]: value }, key),
    /** To the crew, or into one's own hand as the crew leaves it, so that nothing jumps; nobody holds the whistle's cord yet. */
    pass = (key: SteamHand) =>
      mine(key) ? set({ [ownOf(key)]: 0 }, key) : move(key, key === 'whistle' ? 0 : now(key)),
    pull = () => {
      pulling.current = true;
      begin('whistle', 'Whistle');
      move('whistle', 1);
    },
    release = () => {
      if (pulling.current) {
        pulling.current = false;
        set({ whistle: 0 }, 'whistle');
        end();
      }
    };
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  return {
    params,
    set,
    begin,
    end,
    mine,
    now,
    move,
    pass,
    pull,
    release,
    throwCoal: () => controller.triggerGrid(grid.id, 'coal'),
    allToCrew: () =>
      set(Object.fromEntries([...steamHands.map(({ own }) => own), ownCoal].map((own) => [own, 0])), 'crew'),
    /** The whistle sounds as long as its cord is held. */
    holds: {
      onPointerDown: (event: PointerEvent) => {
        event.stopPropagation();
        (event.currentTarget as Element).setPointerCapture(event.pointerId);
        pull();
      },
      onLostPointerCapture: release,
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) {
            pull();
          }
        }
      },
      onKeyUp: release,
      onBlur: release,
    },
  };
}
