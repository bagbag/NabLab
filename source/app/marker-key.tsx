import { passLook } from '../looks';
import { drawnLook } from '../model/field-workspace';
import { panelModel, type FieldLookPanelProps } from './main-controls';
import { addTypes } from './sources';

/** The critical-point marks fields/field-webgpu-view.wgsl draws (filled triangle, outlined inverted triangle, cross). */
export const criticalPointLegend: readonly Readonly<{ glyph: string; name: string }>[] = [
  { glyph: '▲', name: 'Peak' },
  { glyph: '▽', name: 'Pit' },
  { glyph: '×', name: 'Saddle' },
];

/** The phase-singularity marks (plus for winding +, minus for winding −); + is where the phase grows from the x axis toward the y axis (clockwise on screen). */
export const singularityLegend: readonly Readonly<{ glyph: string; name: string }>[] = [
  { glyph: '+', name: 'Winding +' },
  { glyph: '−', name: 'Winding −' },
];

const entries = (legend: readonly Readonly<{ glyph: string; name: string }>[]) =>
  legend.map(({ glyph, name }) => (
    <span key={name}>
      <b aria-hidden='true'>{glyph}</b> {name}
    </span>
  ));

/**
 * Under the dock beside the color scale: what the canvas marks mean while Sources, Critical points or Phase singularities is on.
 * `sourceMarks` are the marked types among the enabled sources ([type, glyph]).
 */
export function MarkerKey(
  props: FieldLookPanelProps & Readonly<{ sourceMarks?: readonly (readonly [string, string])[] }>,
) {
  const { shown, subject } = panelModel(props);
  const { overlays } = passLook(drawnLook(shown), subject, props.outputAvailable).look;
  const sources = overlays.markers === true && props.sourceMarks !== undefined,
    critical = overlays.criticalPoints === true,
    singular = overlays.phaseSingularities === true;
  if (!sources && !critical && !singular) {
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
      {singular && (
        <div>
          <span>Phase singularities</span>
          {entries(singularityLegend)}
        </div>
      )}
    </section>
  );
}
