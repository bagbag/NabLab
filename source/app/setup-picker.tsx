import { option, select } from './control-fields';

type SetupChoice = Readonly<{
  id: string;
  label: string;
  hint: string;
  reason?: string;
  restart?: boolean;
  edited?: boolean;
  differences?: readonly string[];
  emitterName?: string;
}>;

export function SetupPicker({
  choices,
  applied,
  otherEmitter,
  showBlockingReason,
  disabled,
  apply,
}: Readonly<{
  choices: readonly SetupChoice[];
  applied?: SetupChoice;
  otherEmitter?: boolean;
  showBlockingReason?: boolean;
  disabled: boolean;
  apply: (id: string, reset?: true) => void;
}>) {
  const edited = applied?.edited || !!applied?.reason;
  return (
    <>
      {select(
        'Setup',
        edited || otherEmitter ? '' : (applied?.id ?? ''),
        (id) => apply(id),
        [
          option(
            '',
            applied && (edited || otherEmitter)
              ? `${applied.label} · ${edited ? 'edited' : 'applied'}`
              : 'Choose Setup',
            'Select a setup',
          ),
          ...choices.map((choice) =>
            option(
              choice.id,
              choice.restart ? `${choice.label} · Restarts grid` : choice.label,
              choice.reason,
            ),
          ),
        ],
        disabled,
      )}
      {applied && (
        <small>
          {applied.hint}
          {applied.emitterName ? ` · ${applied.emitterName}` : ''}
        </small>
      )}
      {showBlockingReason && applied?.reason && <small>{applied.reason}</small>}
      {applied && (edited || applied.restart) && (
        <button
          type='button'
          aria-label={`${edited ? 'Reset' : 'Reapply'} ${applied.label} setup`}
          title={applied.reason ?? applied.differences?.join('\n')}
          disabled={disabled || !!applied.reason}
          onClick={() => apply(applied.id, true)}
        >
          ↺ {applied.label}
        </button>
      )}
      {choices.map(
        ({ id, label, reason }) =>
          reason && (
            <small key={id}>
              {label} · {reason}
            </small>
          ),
      )}
    </>
  );
}
