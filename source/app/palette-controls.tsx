import {
  gammaSettings,
  layerOf,
  paletteDefaultBounds,
  passScale,
  resolve,
  sameQuantity,
  scaleOf,
  scaleMappings,
  type LookPatch,
  type Look,
  type Scale,
  type QuantityRef,
} from '../looks';
import { pivotsAtZero } from '../model/field-output';
import { typeOf } from '../model/quantity';
import { fieldPalettes } from '../palettes';
import { Bounds, button, check, Numeric, option, select } from './control-fields';
import { DrawerMore } from './drawer-block';
import { lookPresetNumbers } from './look-preset-numbers';
import { panelModel, type FieldLookPanelProps } from './main-controls';
import { PreviewChoice } from './preview-choice';

const paletteChoices = fieldPalettes.map(({ id, name, kind }) => ({ value: id, label: name, group: kind }));

export function PaletteControls({
  panel,
  quantity,
  label,
  shownRange,
}: {
  panel: FieldLookPanelProps;
  quantity: QuantityRef | undefined;
  label: string;
  shownRange?: Readonly<{ min: number; max: number }>;
}) {
  const { look, changeLook, subject, busy, draftContext, targets: views } = panelModel(panel);
  const emit = panel.onIntent;
  const scaleQuantity = quantity ?? { from: 'view' as const };
  const presetNumber = lookPresetNumbers(panel);
  const scaleOwner = (look: Look): Pick<Scale, 'gamma' | 'boost'> | undefined => {
    const authored = scaleOf(look, quantity);
    const field = layerOf(look, 'field');
    const contours = layerOf(look, 'contours');
    return (
      authored ??
      ((field?.draw === 'palette' && sameQuantity(field.quantity, quantity)) ||
      (contours?.levels && sameQuantity(contours.quantity, quantity))
        ? {}
        : undefined)
    );
  };
  const scale = passScale(look, quantity),
    changeScale = (patch: Omit<NonNullable<LookPatch['scale']>, 'quantity'>) =>
      changeLook({ scale: { quantity: scaleQuantity, ...patch } }),
    resolved = resolve(subject, quantity)?.ref;
  const bounds = scale.colorRange === 'fixed' ? scale.fixedBounds : shownRange;
  // Outputs that pivot at zero are marked only by a diverging palette (fx-cykp9). Twilight's ends meet.
  const zeroUncoloured =
    resolved !== undefined &&
    pivotsAtZero(resolved) &&
    fieldPalettes.find((palette) => palette.id === scale.palette)?.kind !== 'diverging';
  return (
    <div class='mc-family' role='group' aria-label={label}>
      <PreviewChoice
        key={`${draftContext}:${views.join(',')}:${JSON.stringify(scaleQuantity)}`}
        label='Scalar palette'
        value={scale.palette}
        choices={paletteChoices}
        disabled={busy}
        preview={(palette) =>
          panel.onLookPreview?.(palette ? { views, quantity: scaleQuantity, palette } : undefined)
        }
        change={(palette) => changeScale({ palette })}
      />
      {zeroUncoloured && (
        <p role='status'>
          Zero has no colour of its own on this palette.{' '}
          {button('Use Berlin', () => changeScale({ palette: 'berlin' }), busy)}
        </p>
      )}
      {select(
        'Color range',
        scale.colorRange,
        (colorRange) =>
          changeScale({
            colorRange: colorRange as 'field' | 'threshold' | 'fixed',
            ...(colorRange === 'fixed' && !scale.fixedBounds
              ? { fixedBounds: paletteDefaultBounds(scale.palette) }
              : {}),
          }),
        [
          option('field', 'Fit field'),
          option('threshold', 'Follow threshold'),
          option('fixed', 'Fixed bounds'),
        ],
        busy,
      )}
      {bounds && (
        <Bounds
          label='Color bounds'
          value={bounds}
          disabled={busy}
          change={(fixedBounds) => changeScale({ colorRange: 'fixed', fixedBounds })}
        />
      )}
      <DrawerMore name={label} count={scale.mapping === 'gamma' ? 6 : 5}>
        {check(
          'Reverse palette',
          scale.reversed,
          (reversed) => changeScale({ reversed: reversed || undefined }),
          busy,
        )}
        <div class='mc-buttons'>
          {button(
            'Fit colors now',
            () => emit({ kind: 'fit-colors', views, ...(quantity ? { quantity } : {}) }),
            busy || resolved === undefined || typeOf(resolved) !== 'scalar',
          )}
          {button(
            'Palette default',
            () => changeScale({ colorRange: 'fixed', fixedBounds: paletteDefaultBounds(scale.palette) }),
            busy,
          )}
        </div>
        {select(
          'Color mapping',
          scale.mapping,
          (mapping) =>
            changeScale({ mapping: mapping === 'linear' ? undefined : (mapping as 'log' | 'gamma') }),
          scaleMappings.map((mapping) => option(mapping.id, mapping.name)),
          busy,
        )}
        {scale.mapping === 'gamma' && (
          <Numeric
            label='Color gamma'
            {...presetNumber(
              scaleOwner,
              (scale) => scale.gamma,
              gammaSettings.value,
              (gamma) => ({ scale: { quantity: scaleQuantity, gamma } }),
            )}
            value={scale.gamma}
            min={gammaSettings.min}
            max={gammaSettings.max}
            slider
            disabled={busy}
            change={(gamma) => changeScale({ gamma })}
          />
        )}
        <Numeric
          label='Color boost'
          {...presetNumber(
            scaleOwner,
            (scale) => scale.boost,
            0,
            (boost) => ({ scale: { quantity: scaleQuantity, boost } }),
          )}
          value={scale.boost}
          min={0}
          max={1}
          disabled={busy}
          change={(boost) => changeScale({ boost })}
        />
      </DrawerMore>
    </div>
  );
}
