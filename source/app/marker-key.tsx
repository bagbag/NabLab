import { panelModel, type FieldLookPanelProps } from './main-controls';
import { addTypes } from './sources';

/** The critical-point marks fields/field-webgpu-view.wgsl draws (filled triangle, outlined inverted triangle, cross). */
export const criticalPointLegend: readonly Readonly<{ glyph: string; name: string }>[] = [
  { glyph: '▲', name: 'Peak' },
  { glyph: '▽', name: 'Pit' },
  { glyph: '×', name: 'Saddle' },
];

const entries = (legend: readonly Readonly<{ glyph: string; name: string }>[]) =>
  legend.map(({ glyph, name }) => (
    <span key={name}>
      <b aria-hidden='true'>{glyph}</b> {name}
    </span>
  ));

/**
 * Under the dock beside the color scale: what the canvas marks mean while Sources or Critical points is on.
 * `sourceMarks` are the marked types among the enabled Living sources ([type, glyph]); undefined outside Living.
 */
export function MarkerKey(
  props: FieldLookPanelProps & Readonly<{ sourceMarks?: readonly (readonly [string, string])[] }>,
) {
  const { overlays } = panelModel(props).look;
  const sources = overlays.markers === true && props.sourceMarks !== undefined,
    critical = overlays.criticalPoints === true;
  if (!sources && !critical) {
    return null;
  }
  const names = new Map<string, string>(addTypes);
  return (
    <section class='main-controls mc-marker-key' aria-label='Marker key'>
      {sources && (
        <div>
          <span>Sources: numbered in source order</span>
          {entries(props.sourceMarks!.map(([type, glyph]) => ({ glyph, name: names.get(type) ?? type })))}
        </div>
      )}
      {critical && (
        <div>
          <span>Critical points</span>
          {entries(criticalPointLegend)}
        </div>
      )}
    </section>
  );
}
