import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { CellDiagram } from '../../app/cell-diagram';
import type { FieldSessionCell } from '../../runtime/field-session';

let host: HTMLDivElement | undefined;

afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

function cell(overrides: Partial<FieldSessionCell> = {}): FieldSessionCell {
  return {
    kind: 'cell',
    generation: { session: 1, document: 1, update: 1 },
    output: { object: 'field', kind: 'scalar', output: 'value' },
    latticeId: 1,
    cell: [3, 4],
    threshold: 0.004,
    ambiguity: 'center',
    observation: {
      available: true,
      code: 3,
      center: 0.00095,
      connectHigh: false,
      segmentCount: 1,
      corners: [0.004, 0.00401, -0.0001, -0.004],
      segments: [
        [
          [0.125, 0.375],
          [0.75, 0.875],
        ],
      ],
    },
    ...overrides,
  };
}

function mount(value: FieldSessionCell | null) {
  host = document.createElement('div');
  host.style.width = '260px';
  document.body.append(host);
  render(h(CellDiagram, { cell: value }), host);
  return {
    update(next: FieldSessionCell | null) {
      render(h(CellDiagram, { cell: next }), host!);
    },
    get section() {
      return host!.querySelector('section')!;
    },
    get svg() {
      return host!.querySelector('svg')!;
    },
  };
}

test('no-selection state keeps the same compact diagram dimensions when a cell is selected', () => {
  const view = mount(null);
  const initialBounds = view.svg.getBoundingClientRect();
  expect(view.svg.getAttribute('viewBox')).toBe('0 0 240 240');
  expect(view.svg.getAttribute('aria-label')).toBe('No cell selected');
  expect(view.svg.querySelector('.cell-diagram-empty')?.textContent).toBe('Select a cell');
  expect(view.section.querySelector('.cell-diagram-summary')?.textContent).toBe(
    'Select a cell to inspect its corners and marching-squares segments.',
  );

  view.update(cell());
  expect(view.svg.getBoundingClientRect().width).toBe(initialBounds.width);
  expect(view.svg.getBoundingClientRect().height).toBe(initialBounds.height);
  expect(view.section.querySelector('h3')?.textContent).toBe('Cell (3, 4) · case 3');
});

test('renders observed corners, equality as high, tiny values, and exact local contour positions', () => {
  const view = mount(cell());
  const topLeft = view.svg.querySelector('[data-corner="Top-left"]')!;
  expect(topLeft.classList.contains('is-high')).toBe(true);
  expect(topLeft.querySelector('.cell-diagram-value')?.textContent).toBe('0.00');
  expect(topLeft.querySelector('.cell-diagram-state')?.textContent).toBe('high');

  const bottomRight = view.svg.querySelector('[data-corner="Bottom-right"]')!;
  expect(bottomRight.classList.contains('is-low')).toBe(true);
  expect(bottomRight.querySelector('.cell-diagram-value')?.textContent).toBe('0.00');

  const segment = view.svg.querySelector('.cell-diagram-segment line')!;
  expect(segment.getAttribute('x1')).toBe('63');
  expect(segment.getAttribute('y1')).toBe('101');
  expect(segment.getAttribute('x2')).toBe('158');
  expect(segment.getAttribute('y2')).toBe('177');
  expect(view.svg.querySelectorAll('.cell-diagram-crossing')).toHaveLength(2);
  expect(view.section.querySelector('.cell-diagram-summary')?.textContent).toBe('1 segment · Not ambiguous');
});

test('uses the observed saddle resolution for center and explicit ambiguity choices', () => {
  const saddle = cell({
    threshold: 0.5,
    observation: {
      available: true,
      code: 5,
      center: 0.5,
      connectHigh: true,
      segmentCount: 2,
      corners: [1, 0, 1, 0],
      segments: [
        [
          [0.5, 0],
          [1, 0.5],
        ],
        [
          [0.5, 1],
          [0, 0.5],
        ],
      ],
    },
  });
  const view = mount(saddle);
  expect(view.section.querySelector('.cell-diagram-summary')?.textContent).toBe(
    '2 segments · High corners connected (center 0.50)',
  );

  view.update(
    cell({
      threshold: 0.5,
      ambiguity: 'low',
      observation: { ...saddle.observation, connectHigh: false },
    }),
  );
  expect(view.section.querySelector('.cell-diagram-summary')?.textContent).toBe(
    '2 segments · Low corners connected',
  );

  view.update(
    cell({
      threshold: 0.5,
      ambiguity: 'decider',
      observation: { ...saddle.observation, connectHigh: false },
    }),
  );
  expect(view.section.querySelector('.cell-diagram-summary')?.textContent).toBe(
    '2 segments · Low corners connected (asymptotic decider)',
  );
});

test('shows an unavailable observation without inventing corner values or segments', () => {
  const view = mount(
    cell({
      observation: { available: false },
    }),
  );
  expect(view.svg.getAttribute('aria-label')).toBe('Selected cell is unavailable');
  expect(view.svg.querySelector('.cell-diagram-empty')?.textContent).toBe('Cell unavailable');
  expect(view.svg.querySelector('[data-corner]')).toBeNull();
  expect(view.svg.querySelector('.cell-diagram-segment')).toBeNull();
});
