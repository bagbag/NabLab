import { headroomRange, type DisplaySettings, type Supersampling } from '../display';
import { MIN_ANALYSIS_CELL_BUDGET } from '../model/analysis-lattice';
import { group, Numeric, option, select } from './control-fields';

/** App display settings: kept in this browser, the same for every scene and Look. */
export function DisplayControls({
  display,
  onChange,
  maxAnalysisCells = Infinity,
  disabled = false,
}: {
  display: DisplaySettings;
  /** The device's cap on the analysis grid; absent until the session reports it. */
  maxAnalysisCells?: number;
  onChange: (display: DisplaySettings) => void;
  disabled?: boolean;
}) {
  return (
    <section class='main-controls mc-panel' aria-label='Display settings'>
      {group(
        'Display',
        'display',
        select(
          'Output',
          display.hdr ? 'hdr' : 'sdr',
          (output) => onChange({ ...display, hdr: output === 'hdr' }),
          [option('sdr', 'SDR'), option('hdr', 'HDR')],
          disabled,
        ),
        display.hdr && (
          <Numeric
            label='HDR headroom'
            value={display.headroom}
            min={headroomRange.min}
            max={headroomRange.max}
            slider
            powersOfTwo
            disabled={disabled}
            change={(headroom) => onChange({ ...display, headroom })}
          />
        ),
        select(
          'Supersampling',
          String(display.supersampling),
          (samples) => onChange({ ...display, supersampling: Number(samples) as Supersampling }),
          [option('1', 'Off'), option('2', '2x2'), option('4', '4x4')],
          disabled,
        ),
        <Numeric
          label='Analysis cells'
          value={Math.min(display.analysisCells, maxAnalysisCells)}
          min={MIN_ANALYSIS_CELL_BUDGET}
          max={Number.isFinite(maxAnalysisCells) ? maxAnalysisCells : undefined}
          integer
          disabled={disabled}
          change={(analysisCells) => onChange({ ...display, analysisCells })}
        />,
      )}
    </section>
  );
}
