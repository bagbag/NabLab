import type { TunnelReading } from '../runtime/tunnel-gauge';
import { SceneReading } from './scene-reading';

/** A share in per cent, with a decimal where little is left. */
export const perCent = (share: number) => {
  const value = 100 * share;
  return `${value.toFixed(value < 9.95 || (value > 90.05 && value < 99.95) ? 1 : 0)} %`;
};

/** How the waves sent at a barrier fared. */
export function TunnelInstrument({ through, back, coming }: TunnelReading) {
  return (
    <SceneReading
      rows={[
        { label: 'Got through', value: perCent(through), color: '#9df0a8' },
        { label: 'Came back', value: perCent(back), color: '#ffb27a' },
        ...(coming > 0.005 ? [{ label: 'On its way', value: perCent(coming) }] : []),
      ]}
      note='Counted from the simulated wave on both sides of the barrier.'
    />
  );
}
