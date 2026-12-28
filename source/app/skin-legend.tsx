import type { SkinView } from '../looks';

import './skin-legend.css';

type Shown = SkinView | 'speed';
/** What the colours of a view say, from one end of its bar to the other; the heat pump names its own. */
const legends: Readonly<Partial<Record<Shown, readonly [name: string, from: string, to: string]>>> = {
  forces: ['Load', 'none', 'high'],
  movement: ['Movement ×20', 'back', 'out'],
  speed: ['Speed', 'rests', 'fast'],
  heat: ['Warmth', 'cool', 'fire'],
  pressure: ['Air pressure', 'pulls', 'pushes'],
  schlieren: ['Air to the left', 'thinner', 'denser'],
  dust: ['Dust', 'none', 'thick'],
  tension: ['Inside the glass', 'pulled', 'pressed'],
  cracks: ['Cracks of this blow', 'first', 'last'],
  wind: ['Speed of the air', 'held up', 'faster'],
  currents: ['Current', 'away from you', 'towards you'],
};

/** The key of a view of a scene's own things; `alone` where no instrument of the scene holds it. */
export function SkinLegend({ shown, alone = false }: { shown: Shown; alone?: boolean }) {
  const legend = legends[shown];
  if (!legend) {
    return null;
  }
  const [name, from, to] = legend;
  return (
    <div class='skin-legend' data-shown={shown} data-alone={alone || undefined}>
      <strong>{name}</strong>
      <span>{from}</span>
      <i />
      <span>{to}</span>
    </div>
  );
}
