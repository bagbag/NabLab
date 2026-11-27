import {
  resolveCompositionMotion,
  sameCompositionValue,
  type MotionOverrides,
  type ResolvedCompositionMotion,
} from '../composition';
import { minimumCoulombMass, type MotionSettings } from '../field';
import { orbitalPresets, orientationAngles, retiltOrbital, type OrbitalProducer } from './complex-field';
import handoff from './desktop-preset-catalogue.json' with { type: 'json' };
import {
  fieldGroupMemberMotion,
  fieldMotionStrength,
  type ComplexFieldObject,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from './field-document';
import type { FieldEditOperation } from './field-edits';

type AnalyticChoice = Readonly<{ id: string; label: string; hint: string }> &
  (
    | Readonly<{ reason: string }>
    | Readonly<{ differences: readonly string[]; edited: boolean; operations: readonly FieldEditOperation[] }>
  );
type Orbital = ComplexFieldObject & { producer: OrbitalProducer };
const isOrbital = (node: FieldObjectDefinition): node is Orbital =>
  node.enabled && node.kind === 'complex-field' && node.producer.kind === 'orbital';

function enabledSubject(
  root: FieldObjectDefinition,
  id: string,
  parent?: FieldGroupDefinition,
): Readonly<{ node: FieldObjectDefinition; parent?: FieldGroupDefinition }> | undefined {
  if (!root.enabled) {
    return;
  }
  if (root.id === id) {
    return { node: root, parent };
  }
  if (root.kind === 'group') {
    for (const child of root.children) {
      const found = enabledSubject(child, id, root);
      if (found) {
        return found;
      }
    }
  }
}

function setupSubject(
  root: FieldGroupDefinition,
  subject: FieldObjectDefinition,
  parent?: FieldGroupDefinition,
):
  | { family: 'complex'; anchor: Orbital | FieldGroupDefinition; orbitals: readonly Orbital[] }
  | { family: 'signed'; anchor: FieldGroupDefinition; motion: MotionSettings; overrides?: MotionOverrides }
  | undefined {
  if (isOrbital(subject)) {
    return { family: 'complex', anchor: subject, orbitals: [subject] };
  }
  if (subject.kind !== 'group') {
    if (parent && !subject.motion.settings) {
      const members = fieldGroupMemberMotion(root, parent.id);
      if (
        members?.mode === 'coulomb' &&
        resolveCompositionMotion(subject.motion, members).mode === 'coulomb'
      ) {
        return {
          family: 'signed',
          anchor: parent,
          motion: members.settings,
          overrides: subject.motion.overrides,
        };
      }
    }
    return;
  }
  const members = subject.children.filter(({ enabled }) => enabled);
  if (subject.aggregate?.kind === 'coherent-amplitude' && members.length === 2 && members.every(isOrbital)) {
    return { family: 'complex', anchor: subject, orbitals: members };
  }
  const motion = fieldGroupMemberMotion(root, subject.id);
  if (motion?.mode === 'coulomb') {
    return { family: 'signed', anchor: subject, motion: motion.settings };
  }
  // The published orbital scenes also wrap a single amplitude in a scalar density or signed reading.
  if (members.length === 1 && subject.aggregate) {
    return setupSubject(root, members[0], subject);
  }
}

export function orbitalAngleEdits(
  orbital: Orbital,
  angle: 'tilt' | 'turn',
  degrees: number,
): FieldEditOperation[] {
  const turned = retiltOrbital(orbital.producer, orbital.frame.rotation, {
    [angle]: (degrees * Math.PI) / 180,
  });
  return [
    { kind: 'replace-complex-producer', target: orbital.id, producer: turned.producer },
    ...(turned.rotation === orbital.frame.rotation
      ? []
      : [
          {
            kind: 'patch-spatial-transform' as const,
            target: orbital.id,
            patch: { frame: { rotation: turned.rotation } },
          },
        ]),
  ];
}

function forceLimit(group: FieldGroupDefinition, settings: MotionSettings): number {
  let limit = Infinity;
  const visit = (node: FieldObjectDefinition, inherited: ResolvedCompositionMotion) => {
    const motion = resolveCompositionMotion(node.motion, inherited);
    if (
      !node.motion.settings &&
      node.motion.overrides?.forceStrength === undefined &&
      motion.mode === 'coulomb' &&
      motion.settings.mass !== undefined
    ) {
      const unit = minimumCoulombMass(fieldMotionStrength(node), { ...motion.settings, forceStrength: 1 });
      if (unit > 0) {
        limit = Math.min(limit, motion.settings.mass / unit);
      }
    }
    if (
      node.kind === 'group' &&
      !node.memberMotion.settings &&
      node.memberMotion.overrides?.forceStrength === undefined
    ) {
      const members = resolveCompositionMotion(node.memberMotion, inherited);
      node.children.forEach((child) => visit(child, members));
    }
  };
  group.children.forEach((node) => visit(node, { mode: 'coulomb', settings }));
  return limit;
}

export function analyticSetupOverview(root: FieldGroupDefinition, living: string, subject: string) {
  const branch = root.children.find(({ id }) => id === living);
  const shown = root.enabled && branch && enabledSubject(branch, subject);
  const owner = shown && setupSubject(root, shown.node, shown.parent);
  if (!owner || owner.anchor.id === living) {
    return;
  }
  const origin = owner.anchor.setupPresetId;
  if (owner.family === 'signed') {
    const { anchor, motion } = owner;
    const choices = handoff.types.signed.setups.map((row): AnalyticChoice => {
      const id = `signed/${row.id}`;
      const { set } = row;
      const settings = {
        bz: set['@group.memberMotion.settings.bz'],
        collision: set['@group.memberMotion.settings.collision'] as MotionSettings['collision'] | undefined,
        restitution: set['@group.memberMotion.settings.restitution'],
      };
      const memberSettings = Object.fromEntries(
        Object.entries(settings).filter(([, value]) => value !== undefined),
      );
      if (
        Object.keys(memberSettings).some(
          (key) => owner.overrides?.[key as keyof MotionOverrides] !== undefined,
        )
      ) {
        return {
          id,
          label: row.label,
          hint: row.hint,
          reason: 'This charge overrides a setting in this Setup.',
        };
      }
      const differences = Object.entries(settings).flatMap(([key, value]) =>
        value !== undefined && value !== motion[key as keyof typeof settings]
          ? [`${key} ${value} → ${motion[key as keyof typeof settings]}`]
          : [],
      );
      const operations: FieldEditOperation[] = [
        { kind: 'patch-motion', targets: [anchor.id], patch: { memberSettings } },
        { kind: 'set-setup-preset', target: anchor.id, preset: id },
      ];
      return {
        id,
        label: row.label,
        hint: row.hint,
        differences,
        edited: differences.length > 0,
        operations,
      };
    });
    return {
      ...owner,
      forceLimit: forceLimit(anchor, motion),
      choices,
      applied: choices.find(({ id }) => id === origin),
    };
  }
  const { anchor, orbitals } = owner;
  const pair = orbitals.length === 2;
  const choices = handoff.types.complex.setups.flatMap((row): readonly AnalyticChoice[] => {
    if (Boolean(row.for) !== pair) {
      return [];
    }
    const id = `complex/${row.id}`;
    if (pair && orbitals[0].producer.modelTimeRate !== orbitals[1].producer.modelTimeRate) {
      return [
        {
          id,
          label: row.label,
          hint: row.hint,
          reason: 'The two orbitals need the same model time rate to keep their relative phase.',
        },
      ];
    }
    const differences: string[] = [];
    const operations: FieldEditOperation[] = orbitals.map((orbital, index) => {
      const terms =
        row.id === '2p'
          ? orbitalPresets['orbital-2p'].terms
          : row.id === 'antibonding' && index === 1
            ? [{ n: 1, l: 0, m: 0, coefficient: [-1, 0] as const }]
            : orbitalPresets['orbital-1s'].terms;
      if (!sameCompositionValue(orbital.producer.terms, terms)) {
        differences.push(`${orbital.name} terms differ`);
      }
      // The aligned central slice of m=0 is entirely nodal. Show a side-on slice when this would blank 2p.
      const normal = orbital.producer.orientation[2];
      const flatNode =
        row.id === '2p' && Math.abs(normal[2]) === 1 && orbital.producer.slice.originBohr[2] === 0;
      if (flatNode) {
        differences.push('The current slice is the 2p nodal plane');
      }
      const producer: OrbitalProducer = {
        ...orbital.producer,
        terms,
        ...(flatNode ? { orientation: orbitalPresets['orbital-2p'].orientation } : {}),
      };
      return { kind: 'replace-complex-producer', target: orbital.id, producer };
    });
    operations.push({ kind: 'set-setup-preset', target: anchor.id, preset: id });
    return [
      { id, label: row.label, hint: row.hint, differences, edited: differences.length > 0, operations },
    ];
  });
  return { ...owner, choices, applied: choices.find(({ id }) => id === origin) };
}

export function orbitalSetupAngles(orbital: Orbital) {
  const { tilt, turn } = orientationAngles(orbital.producer.orientation);
  return { tilt: (tilt * 180) / Math.PI, turn: (turn * 180) / Math.PI };
}
