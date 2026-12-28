import { useSignal } from '@preact/signals';

import type { FieldGeneration } from '../model/field-generation';
import { fieldRefKey, readsPhase, type FieldRef } from '../model/field-output';
import { activeView, drawnNumericReadings, lineProbeQuantity } from '../model/field-workspace';
import { loopVerticesValid } from '../model/loop-probe';
import { typeOf } from '../model/quantity';
import type { ProbePoint, ScalarObservation } from '../model/scalar-probes';
import { roomSeatSpot, roomOpenings, roomWindow } from '../model/scene-presentation';
import { surfaceLine } from '../model/view-tilt';
import {
  clearEdges,
  viewCssToWorld,
  viewWorldToCss,
  type ViewPoint,
  type ViewTransform,
} from '../model/view-transform';
import { phaselessFieldSessionOutputFor } from '../runtime/field-session';
import type { RoomReading } from '../runtime/room-gauge';
import { formatSampleUnit, formatSampleValue } from '../visuals';
import { LineProbePicker, ProbePlot } from './field-probe-panel';
import type { EffectiveScalarControls, MainController } from './main-controller';
import { RoomSeat, RoomWindowGrip, roomAirOf, roomSeatGrip } from './room-instrument';
import { useStageOverviewClearance } from './stage-overview-clearance';

type RadioSignal = Readonly<{
  outputs: readonly FieldRef[];
  generation: FieldGeneration;
  time: number;
  playing: boolean;
}>;

const svgPoints = (points: readonly ViewPoint[]) => points.map(({ x, y }) => `${x},${y}`).join(' ');

const integral = (name: string, value: number | null, units: string | undefined, reason?: string) => (
  <label class='explorer-loop-result'>
    {name}
    <output title={reason}>
      {value === null
        ? 'Unavailable'
        : `${value === 0 ? '0' : value.toPrecision(4)}${units && units !== 'dimensionless' ? ` ${units}` : ''}`}
    </output>
  </label>
);

function relativeSignal(
  signal: RadioSignal,
  sample: ScalarObservation | undefined,
  controls: EffectiveScalarControls | undefined,
): number | undefined {
  const current = ({ time, generation }: Pick<ScalarObservation, 'time' | 'generation'>) => {
    if (
      generation.session !== signal.generation.session ||
      generation.document !== signal.generation.document ||
      generation.update > signal.generation.update
    ) {
      return false;
    }
    const age = signal.time - time;
    // Edits and restarts can publish a different field at the same scene time.
    if (Math.abs(age) <= 1e-6) {
      return generation.update === signal.generation.update;
    }
    return signal.playing && age > 0 && age <= 0.35;
  };
  const maximum = controls?.statistics.max;
  const value = sample?.value;
  if (
    sample &&
    controls?.statistics.available &&
    value != null &&
    maximum !== undefined &&
    Number.isFinite(value) &&
    Number.isFinite(maximum) &&
    maximum > 0 &&
    current(sample) &&
    current(controls.identity) &&
    Math.abs(sample.time - controls.identity.time) <= (signal.playing ? 0.25 : 1e-6)
  ) {
    return Math.round(100 * Math.max(0, Math.min(1, value / maximum)));
  }
  return undefined;
}

export function ProbeGeometryOverlay({
  controller,
  surface,
  lineStart,
  loopDraft,
  view,
  labelOf,
  dyeGrids,
  seismographGrids,
  radioSignal,
  seat,
  overview,
  wipe,
}: {
  controller: MainController;
  surface: number;
  lineStart: ProbePoint | null;
  loopDraft?: readonly ProbePoint[];
  view: ViewTransform;
  labelOf: (output: FieldRef) => string;
  dyeGrids?: readonly string[];
  seismographGrids?: readonly string[];
  radioSignal?: RadioSignal;
  /** What the gauges of a shown room read. */
  seat?: RoomReading;
  overview: HTMLElement | null;
  wipe?: Readonly<{ minX: number; maxX: number; onFocusCovered?: () => void }>;
}) {
  const workspace = controller.workspace.value;
  const probes = workspace.probes;
  const pointProbe = probes.point?.view === surface ? probes.point : null;
  const lineProbe = probes.line?.view === surface ? probes.line : null;
  const loopProbe = probes.loop?.view === surface ? probes.loop : undefined;
  const dragged = useSignal<{ pointer: number; handle: 'point' | 'start' | 'end' | number } | null>(null);
  const css = (p: ProbePoint) => viewWorldToCss(view, { x: p[0], y: p[1] });
  const point = pointProbe && css(pointProbe.position);
  const pointReadout = useStageOverviewClearance(overview, wipe?.minX, wipe?.maxX, point?.x, point?.y);
  /** The straight line between two points of the world, along the surface where the view is tilted. */
  const between = (a: ProbePoint, b: ProbePoint) =>
    surfaceLine(
      view,
      (share) => ({ x: a[0] + (b[0] - a[0]) * share, y: a[1] + (b[1] - a[1]) * share }),
      48,
    ) ?? [css(a), css(b)];
  const start = lineProbe && css(lineProbe.start);
  const end = lineProbe && css(lineProbe.end);
  const pending = lineStart && css(lineStart);
  const loop = loopProbe?.vertices.map(css);
  const draft = loopDraft?.map(css);
  const loopLine = loopProbe?.vertices.flatMap((at, i, all) => between(at, all[(i + 1) % all.length])),
    draftLine = loopDraft?.slice(1).flatMap((at, i) => between(loopDraft[i], at));
  const { cssWidth, cssHeight } = view.raster;
  const clear = clearEdges(view.raster);
  const anchor = (p: ViewPoint) => ({
    left: (100 * p.x) / cssWidth + '%',
    top: (100 * p.y) / cssHeight + '%',
  });
  const onScreen = (p: ViewPoint) =>
    p.x >= -0.5 && p.x <= cssWidth + 0.5 && p.y >= -0.5 && p.y <= cssHeight + 0.5;
  const clipWidth = wipe ? wipe.maxX - wipe.minX : undefined;
  const inClip = (p: ViewPoint) => !wipe || (wipe.maxX > wipe.minX && p.x >= wipe.minX && p.x <= wipe.maxX);
  const paneWidth = clipWidth === undefined ? undefined : Math.max(0, clipWidth - 16);
  const displayPane = activeView(workspace, surface);
  const choices = displayPane ? drawnNumericReadings(displayPane, controller.outputAvailable) : [];
  const dyeProbe = choices.some(({ object, output }) => output === 'value' && dyeGrids?.includes(object));
  const recordingQuantity = choices[0];
  const air = displayPane && roomAirOf(controller.document.value, displayPane.subject.object);
  const enabledSash = (id: string) =>
    controller.document.value.root.children.some(
      (child) => child.kind === 'group' && child.children.some((node) => node.id === id && node.enabled),
    );
  // Under a Look of something else the armchair says nothing, and the probe reads what is shown.
  const roomReading = air
    ? choices.find(({ object, output }) => output === 'value' && object === displayPane.subject.object)
    : undefined;
  // The armchair stands on the floor; a probe placed elsewhere in the room stays a probe.
  const room =
    air && pointProbe && Math.abs(roomSeatSpot(air, pointProbe.position[0]).y - pointProbe.position[1]) < 1e-3
      ? air
      : undefined;
  const seismograph = recordingQuantity && seismographGrids?.includes(recordingQuantity.object);
  const lineQuantity = lineProbe && lineProbeQuantity(workspace, controller.outputAvailable);
  const lineReading = lineProbe && controller.lineReading.value;
  const phaseUnavailable = (quantity: FieldRef) =>
    readsPhase(quantity) &&
    phaselessFieldSessionOutputFor(controller.committed.value?.outputs, quantity) !== undefined;
  const lineUnavailable = lineQuantity && phaseUnavailable(lineQuantity);
  const remove = (role: 'point' | 'line' | 'loop') => controller.removeProbe(role, surface);
  const handle = (p: ViewPoint | null, which: 'point' | 'start' | 'end' | number, label: string) => {
    const holding = dragged.value?.handle === which;
    if (!p || (!onScreen(p) && !holding)) {
      return null;
    }
    const clipped = !inClip(p);
    const endDrag = (button: HTMLButtonElement) => {
      if (dragged.peek()?.handle !== which) {
        return;
      }
      dragged.value = null;
      if (clipped && document.activeElement === button) {
        wipe?.onFocusCovered?.();
      }
    };
    return (
      <button
        type='button'
        key={which}
        style={{
          ...anchor(p),
          // The whole armchair moves, not only its upper sensor.
          ...(which === 'point' && room && roomSeatGrip(view)),
        }}
        class='explorer-probe-handle'
        inert={(clipped && !holding) || undefined}
        tabIndex={clipped ? -1 : undefined}
        aria-label={label}
        aria-keyshortcuts='Delete'
        title={label}
        onPointerDown={(event) => {
          if (
            event.altKey ||
            event.shiftKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.button !== 0 ||
            controller.replacementPending.value
          ) {
            return;
          }
          event.stopPropagation();
          dragged.value = { handle: which, pointer: event.pointerId };
          if (event.isTrusted) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        }}
        onPointerMove={(event) => {
          if (
            dragged.value?.handle !== which ||
            dragged.value.pointer !== event.pointerId ||
            controller.replacementPending.value
          ) {
            return;
          }
          event.stopPropagation();
          const stage = event.currentTarget.closest('.explorer-stage')?.getBoundingClientRect();
          if (!stage || !stage.width || !stage.height) {
            return;
          }
          const next = viewCssToWorld(view, {
            x: Math.max(0, Math.min(cssWidth, ((event.clientX - stage.left) * cssWidth) / stage.width)),
            y: Math.max(0, Math.min(cssHeight, ((event.clientY - stage.top) * cssHeight) / stage.height)),
          });
          const spot = which === 'point' && room ? roomSeatSpot(room, next.x) : next;
          const position: ProbePoint = [spot.x, spot.y];
          const current = controller.workspace.value.probes;
          if (which === 'point' && current.point?.view === surface) {
            controller.setProbes({ ...current, point: { ...current.point, position } });
          } else if (typeof which === 'number') {
            if (current.loop?.view === surface && controller.workspace.value.tool === 'loop') {
              const vertices = current.loop.vertices.map((vertex, index) =>
                index === which ? position : vertex,
              );
              if (loopVerticesValid(vertices)) {
                controller.setProbes({ ...current, loop: { view: surface, vertices } });
              }
            }
          } else if (which !== 'point' && current.line?.view === surface) {
            controller.setProbes({ ...current, line: { ...current.line, [which]: position } });
          }
        }}
        onPointerUp={(event) => {
          if (dragged.value?.handle === which && dragged.value.pointer === event.pointerId) {
            event.stopPropagation();
            endDrag(event.currentTarget);
          }
        }}
        onPointerCancel={(event) => endDrag(event.currentTarget)}
        onLostPointerCapture={(event) => endDrag(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === 'Delete') {
            event.preventDefault();
            event.stopPropagation();
            remove(typeof which === 'number' ? 'loop' : which === 'point' ? 'point' : 'line');
          }
        }}
      />
    );
  };
  const removeButton = (role: 'point' | 'line' | 'loop') => (
    <button type='button' aria-label={'Remove ' + role + ' probe'} onClick={() => remove(role)}>
      ×
    </button>
  );
  const pointWidth = paneWidth === undefined ? undefined : Math.min(seismograph ? 176 : 235, paneWidth);
  const lineWidth = paneWidth === undefined ? undefined : Math.min(210, paneWidth);
  const pointClipped = !!(wipe && point && (!inClip(point) || (paneWidth ?? 0) < 120));
  const lineClipped = !!(wipe && (paneWidth ?? 0) < 120);
  const reading = controller.loopReading.value;
  const loopReading =
    loopProbe &&
    reading?.view === surface &&
    displayPane &&
    fieldRefKey(reading.output) === fieldRefKey(displayPane.subject)
      ? reading
      : null;
  const loopUnit = loopReading && controller.outputUnits(loopReading.output);
  const integralUnit =
    loopUnit === 'world/scene-second'
      ? 'world²/scene-second'
      : loopUnit && loopUnit !== 'dimensionless'
        ? `${loopUnit} · world`
        : 'world';
  const loopWidth = paneWidth === undefined ? 208 : Math.min(208, paneWidth);
  return (
    <>
      <svg
        class='explorer-probe-overlay'
        aria-hidden='true'
        width={cssWidth}
        height={cssHeight}
        viewBox={`0 0 ${cssWidth} ${cssHeight}`}
        preserveAspectRatio='none'
        data-line-start={lineStart ? 'true' : 'false'}
        data-loop-draft={draft ? 'true' : undefined}
        style={{ width: '100%', height: '100%' }}
      >
        {start && end && !view.tilt && (
          <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} class='explorer-probe-line' />
        )}
        {lineProbe && view.tilt && (
          <polyline
            points={svgPoints(between(lineProbe.start, lineProbe.end))}
            fill='none'
            class='explorer-probe-line'
          />
        )}
        {start && <circle cx={start.x} cy={start.y} r='5' class='explorer-probe-line-point' />}
        {end && <circle cx={end.x} cy={end.y} r='5' class='explorer-probe-line-point' />}
        {point &&
          !room &&
          (dyeProbe ? (
            <g transform={`translate(${point.x} ${point.y})`} data-dye-probe>
              <rect x='-3' y='-17' width='6' height='15' rx='3' fill='#fbf0e3' />
              <path d='M0 -11V0' stroke='#e4674b' stroke-width='2' stroke-linecap='round' />
              <circle r='4.5' fill='#e4674b' stroke='#fbf0e3' stroke-width='1.5' />
            </g>
          ) : seismograph ? (
            <path
              d={`M${point.x - 7} ${point.y + 4} l7 -12 7 12 Z`}
              fill='#e9b46a'
              stroke='#5b3821'
              data-seismograph
            />
          ) : (
            <circle cx={point.x} cy={point.y} r='5' class='explorer-probe-point' />
          ))}
        {loopLine && <polygon points={svgPoints(loopLine)} fill='none' class='explorer-probe-line' />}
        {draftLine && <polyline points={svgPoints(draftLine)} fill='none' class='explorer-probe-line' />}
        {loop?.map(({ x, y }, i) => (
          <circle key={i} cx={x} cy={y} r='4' class='explorer-probe-line-point' />
        ))}
        {draft?.map(({ x, y }, i) => (
          <circle key={i} cx={x} cy={y} r='5' class='explorer-probe-pending' />
        ))}
        {pending && <circle cx={pending.x} cy={pending.y} r='6' class='explorer-probe-pending' />}
      </svg>
      {point && pointProbe && room && (
        <RoomSeat
          view={view}
          air={room}
          x={pointProbe.position[0]}
          reading={roomReading && seat}
          clip={wipe}
        />
      )}
      {air && (
        <RoomWindowGrip
          view={view}
          air={air}
          opening={roomOpenings.find((opening) => enabledSash(roomWindow.sashes[opening])) ?? 'open'}
          onOpening={(opening) => {
            const sashes = Object.values(roomWindow.sashes);
            void controller.edit([
              { kind: 'set-enabled', targets: [roomWindow.sashes[opening]], enabled: true },
              {
                kind: 'set-enabled',
                targets: sashes.filter((id) => id !== roomWindow.sashes[opening]),
                enabled: false,
              },
            ]);
          }}
        />
      )}
      {handle(point, 'point', room ? 'Move the armchair' : 'Move point probe')}
      {handle(start, 'start', 'Move line start')}
      {handle(end, 'end', 'Move line end')}
      {workspace.tool === 'loop' &&
        !draft &&
        loop?.map((vertex, index) => handle(vertex, index, `Move loop vertex ${index + 1}`))}
      {loop && !lineClipped && (
        <section
          class='explorer-probe-readout explorer-loop-readout'
          aria-label='Loop probe readout'
          style={{
            left: wipe && `calc(max(var(--cover-left), ${wipe.minX}px) + 0.5rem)`,
            width: loopWidth + 'px',
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <header>Loop {removeButton('loop')}</header>
          {loopReading?.kind === 'vector' ? (
            <>
              {integral('Circulation', loopReading.circulation, integralUnit, loopReading.boundaryReason)}
              {integral('Enclosed curl', loopReading.curl, integralUnit, loopReading.areaReason)}
              {integral('Outward flux', loopReading.flux, integralUnit, loopReading.boundaryReason)}
              {integral('Enclosed divergence', loopReading.divergence, integralUnit, loopReading.areaReason)}
            </>
          ) : loopReading?.kind === 'scalar' ? (
            integral(
              'Gradient line integral',
              loopReading.gradient,
              loopUnit ?? undefined,
              loopReading.boundaryReason,
            )
          ) : (
            <output>
              {loopReading?.reason ?? controller.loopFailure.value ?? 'Waiting for measurement'}
            </output>
          )}
          {loopReading && <span>t {loopReading.time.toFixed(2)} s</span>}
        </section>
      )}
      {point && !(room && roomReading) && onScreen(point) && (
        <section
          class='explorer-probe-readout explorer-point-readout'
          ref={pointReadout}
          data-seismograph-readout={seismograph || undefined}
          aria-label='Point probe readout'
          inert={pointClipped || undefined}
          style={{
            display: pointClipped ? 'none' : undefined,
            maxWidth: pointWidth === undefined ? undefined : pointWidth + 'px',
            left:
              (wipe && pointWidth !== undefined
                ? Math.max(wipe.minX + 8, Math.min(wipe.maxX - 8 - pointWidth, point.x + 12))
                : Math.max(clear.left, Math.min(clear.right - 180, point.x + 12))) + 'px',
            ...(point.y > cssHeight / 2
              ? { bottom: cssHeight - point.y + 12 + 'px' }
              : { top: point.y + 12 + 'px' }),
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <header>
            {seismograph ? 'Seismograph' : 'Point'} {removeButton('point')}
          </header>
          {choices.length ? (
            choices.map((quantity) => {
              const key = fieldRefKey(quantity);
              const sample = controller.pointReadings.value.get(key);
              const value = phaseUnavailable(quantity) ? null : sample?.value;
              const unit = controller.outputUnits(quantity);
              const percent = radioSignal?.outputs.some((ref) => fieldRefKey(ref) === key)
                ? relativeSignal(radioSignal, sample, controller.getQuantityControls(surface, quantity))
                : undefined;
              return (
                <output key={key} data-reading={key} data-value={value}>
                  {labelOf(quantity)} ·{' '}
                  {value == null
                    ? 'Unavailable'
                    : `${formatSampleValue(value, unit, 'preserve-nonzero')}${formatSampleUnit(unit)}`}
                  {percent !== undefined && (
                    <span class='explorer-signal-reading' data-relative-signal={percent}>
                      <svg aria-hidden='true' width='22' height='14' viewBox='0 0 22 14'>
                        {[0, 25, 50, 75].map((limit, index) => (
                          <rect
                            key={limit}
                            x={index * 6}
                            y={10 - index * 3}
                            width='4'
                            height={4 + index * 3}
                            rx='1'
                            fill={percent > limit ? '#82dac4' : '#586274'}
                          />
                        ))}
                      </svg>
                      {percent}% of sampled peak
                    </span>
                  )}
                </output>
              );
            })
          ) : (
            <output>No drawn numeric reading</output>
          )}
          {seismograph && (
            <>
              <label>
                <input
                  type='checkbox'
                  checked={probes.recording}
                  onChange={(event) =>
                    controller.setProbes({
                      ...controller.workspace.value.probes,
                      recording: event.currentTarget.checked,
                    })
                  }
                />
                Record trace
              </label>
              <ProbePlot
                id={`seismograph-${surface}`}
                title='Seismograph trace'
                samples={controller.pointHistory.value
                  .slice(-120)
                  .map(({ time, value }) => ({ x: time, value }))}
                xLabel='Time (s)'
                unit={controller.outputUnits(recordingQuantity)}
                angular={typeOf(recordingQuantity) === 'angle'}
              />
            </>
          )}
        </section>
      )}
      {lineProbe && (
        <section
          class='explorer-probe-readout explorer-line-readout'
          aria-label='Line probe readout'
          inert={lineClipped || undefined}
          style={
            wipe && lineWidth !== undefined
              ? {
                  display: lineClipped ? 'none' : undefined,
                  left: wipe.maxX - 8 - lineWidth + 'px',
                  right: 'auto',
                  width: lineWidth + 'px',
                }
              : undefined
          }
          onPointerDown={(event) => event.stopPropagation()}
        >
          <header>Line {removeButton('line')}</header>
          <LineProbePicker
            line={lineProbe}
            choices={choices}
            labelOf={labelOf}
            change={(line) => controller.setProbes({ ...controller.workspace.value.probes, line })}
          />
          {lineReading && lineQuantity && !lineUnavailable ? (
            <ProbePlot
              id={'stage-line-profile-' + surface}
              title={labelOf(lineQuantity)}
              samples={lineReading.values.map((value, index) => ({ x: index, value }))}
              xLabel='Start → end'
              unit={controller.outputUnits(lineQuantity)}
              angular={typeOf(lineQuantity) === 'angle'}
            />
          ) : (
            <output>
              {lineUnavailable
                ? 'Unavailable'
                : lineQuantity
                  ? 'Waiting for profile'
                  : 'No drawn numeric reading'}
            </output>
          )}
        </section>
      )}
    </>
  );
}
