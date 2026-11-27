import { fieldRefKey } from '../model/field-output';
import { lineProbeQuantity, type MainWorkspace } from '../model/field-workspace';
import { scalarLinePoints } from '../model/scalar-probes';
import type { SodFront } from '../model/scene-presentation';
import type { ViewPoint } from '../model/view-transform';
import type { FieldCaptureView } from '../runtime/field-session';
import { publishedViewOutput } from './field-probe-plan';
import type { LineReading } from './probe-coordinator';

type LineFrame = Pick<FieldCaptureView, 'submitted' | 'workspace' | 'outputs' | 'time'>;

export function matchesLineReading(workspace: MainWorkspace, reading: LineReading) {
  const line = workspace.probes.line;
  const quantity = lineProbeQuantity(workspace);
  return (
    line &&
    quantity &&
    line.view === reading.line.view &&
    fieldRefKey(quantity) === fieldRefKey(reading.output) &&
    line.start[0] === reading.line.start[0] &&
    line.start[1] === reading.line.start[1] &&
    line.end[0] === reading.line.end[0] &&
    line.end[1] === reading.line.end[1]
  );
}

export function acceptedLineProfile(
  { submitted, workspace, outputs, time }: LineFrame,
  reading: LineReading | null | undefined,
  stage?: MainWorkspace,
): LineReading | undefined {
  if (
    !reading ||
    reading.line.view !== submitted.surface ||
    !matchesLineReading(workspace, reading) ||
    (stage && !matchesLineReading(stage, reading))
  ) {
    return undefined;
  }
  const { generation } = submitted;
  const age = time - reading.time;
  // A live gather may finish just after its frame. Beyond this window the shock can cross two sample intervals.
  const live = stage?.playback.playing === true && workspace.playback.playing;
  if (
    reading.generation.session !== generation.session ||
    reading.generation.document !== generation.document ||
    reading.generation.update > generation.update ||
    age < 0 ||
    (live ? age > 0.15 : age !== 0 || reading.generation.update !== generation.update)
  ) {
    return undefined;
  }
  const output = publishedViewOutput(workspace, outputs, submitted.surface, reading.output);
  return output?.descriptor?.lattice.id === reading.latticeId ? reading : undefined;
}

function detectSodFronts(values: readonly number[]): Readonly<Record<SodFront, number>> | undefined {
  if (values.length < 16) {
    return undefined;
  }
  const range = values[0] - values[values.length - 1];
  if (range <= Math.abs(values[0]) * 0.05 || range <= 0) {
    return undefined;
  }
  const groups: { first: number; last: number; drop: number; weightedIndex: number }[] = [];
  let rise = 0;
  for (let index = 0; index < values.length - 1; index++) {
    const drop = (values[index] - values[index + 1]) / range;
    rise += Math.max(0, -drop);
    if (drop >= 0.01) {
      const last = groups.at(-1);
      if (last && last.last === index - 1) {
        last.last = index;
        last.drop += drop;
        last.weightedIndex += (index + 0.5) * drop;
      } else {
        groups.push({ first: index, last: index, drop, weightedIndex: (index + 0.5) * drop });
      }
    }
  }
  const distinct = groups.filter(({ drop }) => drop >= 0.07);
  const [fan, contact, shock] = distinct;
  if (
    !fan ||
    !contact ||
    !shock ||
    distinct.length !== 3 ||
    rise > 0.04 ||
    fan.first === 0 ||
    shock.last === values.length - 2 ||
    fan.last - fan.first + 1 < Math.max(3, contact.last - contact.first + 2, shock.last - shock.first + 2)
  ) {
    return undefined;
  }
  const center = ({ drop, weightedIndex }: typeof fan) => weightedIndex / drop;
  return { expansion: center(fan), contact: center(contact), shock: center(shock) };
}

/** Detect the broad left fan and two separated right jumps within one finite span. */
export function sodFrontPositions({
  line,
  values,
}: Pick<LineReading, 'line' | 'values'>): Readonly<Record<SodFront, ViewPoint>> | undefined {
  const count = scalarLinePoints(line.start, line.end).length;
  if (line.start[0] >= line.end[0] || values.length !== count) {
    return undefined;
  }
  let positions: Readonly<Record<SodFront, ViewPoint>> | undefined;
  let span: number[] = [];
  for (let index = 0; index <= count; index++) {
    const value = values[index];
    if (value != null && Number.isFinite(value)) {
      span.push(value);
      continue;
    }
    const fronts = detectSodFronts(span);
    if (fronts) {
      if (positions) {
        return undefined;
      }
      const at = (center: number): ViewPoint => {
        const fraction = (index - span.length + center) / (count - 1);
        return {
          x: line.start[0] + fraction * (line.end[0] - line.start[0]),
          y: line.start[1] + fraction * (line.end[1] - line.start[1]),
        };
      };
      positions = { expansion: at(fronts.expansion), contact: at(fronts.contact), shock: at(fronts.shock) };
    }
    span = [];
  }
  return positions;
}
