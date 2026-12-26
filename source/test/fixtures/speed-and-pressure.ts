import type { Look } from '../../looks';
import type { FieldScene } from '../../model/field-scenes';

/** A wind scene whose view colours the speed and draws the pressure as level lines: two readings, two scales. */
export function withSpeedAndPressure<T extends Pick<FieldScene, 'workspace'>>(scene: T): T {
  const { workspace } = scene;
  const { viewState } = workspace;
  const [view] = viewState.views;
  const speed = { from: 'view', derive: [{ op: 'magnitude' }] } as const;
  const pressure = {
    object: view.subject.object,
    kind: 'scalar',
    output: 'named',
    name: 'pressure',
  } as const;
  const look: Look = {
    layers: [
      { kind: 'field', quantity: speed, draw: 'palette' },
      { kind: 'contours', quantity: pressure, levels: { count: 8 } },
      { kind: 'ribbons' },
    ],
    scales: [
      { quantity: speed, palette: 'gray' },
      { quantity: pressure, palette: 'plasma' },
    ],
    frame: { readout: true, legend: true },
  };
  return {
    ...scene,
    workspace: {
      ...workspace,
      viewState: { ...viewState, views: [{ ...view, look, lookId: 'custom' }] },
    },
  };
}
