import { particlesApply, reliefApplies } from '../looks';
import { check, Numeric } from './control-fields';
import { panelModel, type FieldLookPanelProps } from './main-controls';

/** Layers tab: what is drawn over or with the field, one switch row each. */
export function LayersPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit } = props;
  const m = panelModel(props);
  const { look, view, busy, scalarDisabled, changeLook } = m;
  return (
    <section class='main-controls mc-panel' aria-label='Layers' key={`layers:${m.draftContext}`}>
      <div class='mc-layer-grid'>
        {check('Level contours', look.levels, (levels) => changeLook({ levels }), scalarDisabled)}
        {check(
          'Palette-colored levels',
          look.coloredLevels,
          (coloredLevels) => changeLook({ coloredLevels }),
          scalarDisabled,
        )}
        {check(
          'Relief',
          look.relief === true,
          (relief) => changeLook({ relief }),
          busy || !reliefApplies(look.shading, view.output),
        )}
        {check('Bloom', look.bloom === true, (bloom) => changeLook({ bloom }), busy)}
        {check(
          'Particles',
          look.particles === true,
          (particles) => changeLook({ particles }),
          busy || !particlesApply(view.output),
        )}
        {check('Gradient arrows', look.gradient, (gradient) => changeLook({ gradient }), scalarDisabled)}
        {(
          [
            ['contour', 'Contour'],
            ['grid', 'Grid'],
            ['points', 'Point classes'],
            ['values', 'Sample values'],
            ['markers', 'Sources'],
            ['orbitPaths', 'Orbit paths'],
          ] as const
        ).map(([key, label]) =>
          check(
            label,
            look.overlays[key],
            (value) => changeLook({ overlays: { ...look.overlays, [key]: value } }),
            busy,
          ),
        )}
        {check('Cell diagram', w.diagram, (value) => emit({ kind: 'diagram', value }), busy)}
      </div>
      <Numeric
        label='Gradient arrow density'
        value={look.arrowDensity}
        min={1}
        max={5}
        integer
        disabled={scalarDisabled}
        change={(arrowDensity) => changeLook({ arrowDensity })}
      />
    </section>
  );
}
