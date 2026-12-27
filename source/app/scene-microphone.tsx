import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';

import './scene-microphone.css';

/** The microphone of a scene, with what tells where it is. The stage takes its drags, over all else that a hand can take. */
export function SceneMicrophone({
  at,
  size,
  label = 'Microphone',
  indoors,
  view,
}: {
  at: ViewPoint;
  size: number;
  label: string | undefined;
  indoors: boolean;
  view: ViewTransform;
}) {
  const { x, y } = viewWorldToCss(view, at);
  return (
    <div
      class='scene-microphone'
      data-microphone
      style={{ left: `${x}px`, top: `${y}px`, height: `${Math.max(30, size * view.pixelsPerWorld)}px` }}
    >
      <svg viewBox='-10 -14 20 28' aria-hidden='true'>
        <rect x={-4.5} y={-13} width={9} height={16} rx={4.5} />
        <path d='M-8 -2v1a8 8 0 0 0 16 0v-1M0 7v6M-5 13h10' />
      </svg>
      <span>{indoors ? 'Indoors' : label}</span>
    </div>
  );
}
