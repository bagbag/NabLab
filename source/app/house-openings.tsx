import type { FieldDocument } from '../model/field-document';
import {
  houseLayout,
  houseOpenings,
  houseSpot,
  houseSteam,
  isLit,
  openIn,
  stoveFire,
  type Metres,
} from '../model/house-scene';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';

const { stove, chimney } = houseLayout;

/** What a click opens, shuts or lights in a house: its windows and doors, the chimney's flap, the stove, the shower and the pot. */
export function HouseOpenings({
  document,
  view,
  steaming,
  onSwitch,
  onSteam,
}: Readonly<{
  document: FieldDocument;
  view: ViewTransform;
  /** Whether the shower or the pot steams, by its setting's name. */
  steaming: (setting: string) => boolean;
  onSwitch: (id: string, enabled: boolean) => void;
  onSteam: (setting: string, on: boolean) => void;
}>) {
  const { cssWidth, cssHeight } = view.raster;
  const open = openIn(document),
    lit = isLit(document);
  const grip = (id: string, [left, right, from, to]: Metres, label: string, act: () => void) => {
    const high = viewWorldToCss(view, houseSpot(left, to)),
      low = viewWorldToCss(view, houseSpot(right, from));
    return (
      <button
        key={id}
        type='button'
        class='explorer-probe-handle'
        data-house-opening={id}
        aria-label={label}
        title={label}
        style={{
          left: `${(50 * (high.x + low.x)) / cssWidth}%`,
          top: `${(50 * (high.y + low.y)) / cssHeight}%`,
          width: `${Math.max(32, low.x - high.x)}px`,
          height: `${Math.max(28, low.y - high.y)}px`,
          borderRadius: '6px',
          cursor: 'pointer',
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={act}
      />
    );
  };
  return (
    <>
      {houseOpenings.map(({ id, name, gap }) =>
        grip(id, gap, `${open.has(id) ? 'Shut' : 'Open'}: ${name}`, () => onSwitch(id, open.has(id))),
      )}
      {houseSteam.map(({ id, name, at }) =>
        grip(id, at, `Turn the ${name} ${steaming(id) ? 'off' : 'on'}`, () => onSteam(id, !steaming(id))),
      )}
      {grip(
        stoveFire,
        [stove.left, chimney.left, stove.bottom, stove.top],
        lit ? 'Put the fire out' : 'Light the fire',
        () => onSwitch(stoveFire, !lit),
      )}
    </>
  );
}
