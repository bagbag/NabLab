import { ContextPopover } from './context-popover';
import { PresetChoices } from './preset-choices';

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
  context,
  applied,
  otherEmitter,
  disabled,
  apply,
}: Readonly<{
  choices: readonly SetupChoice[];
  context: string;
  applied?: SetupChoice;
  otherEmitter?: boolean;
  disabled: boolean;
  apply: (id: string, reset?: true) => void;
}>) {
  const edited = applied?.edited || !!applied?.reason;
  const active = edited || otherEmitter ? undefined : applied?.id;
  const label = applied
    ? `${applied.label}${edited ? ' · edited' : otherEmitter ? ' · applied' : ''}`
    : 'Choose Setup';
  const details = applied?.reason || applied?.differences?.join('\n') || applied?.hint;
  const available = choices.flatMap(({ id, label, hint, reason, restart }) =>
    reason ? [] : [{ value: id, label, description: restart ? `${hint} · Restarts grid` : hint }],
  );
  const reasons = choices.flatMap(({ id, label, reason }) =>
    reason
      ? [
          <small key={id}>
            {label} is not available. {reason}
          </small>,
        ]
      : [],
  );
  return (
    <>
      <div class='explorer-setup-entry'>
        <span>Setup</span>
        <div class='explorer-setup-actions'>
          <ContextPopover
            label='Setup'
            tool={context}
            anchor={
              <>
                {label} <span aria-hidden='true'>▾</span>
              </>
            }
            disabled={disabled || !available.length}
            title={details}
            description={label}
            value={active ?? ''}
            mountOnOpen
          >
            {(close) => (
              <>
                <PresetChoices
                  label='Setup presets'
                  choices={available}
                  active={active}
                  disabled={disabled}
                  expanded
                  pick={(id) => {
                    close();
                    apply(id);
                  }}
                />
                {reasons}
              </>
            )}
          </ContextPopover>
          {applied && (edited || applied.restart) && (
            <button
              type='button'
              aria-label={`${edited ? 'Reset' : 'Reapply'} ${applied.label} setup`}
              title={applied.reason ?? applied.differences?.join('\n')}
              disabled={disabled || !!applied.reason}
              onClick={() => apply(applied.id, true)}
            >
              <span aria-hidden='true'>↺</span>
            </button>
          )}
        </div>
      </div>
      {applied && (
        <small>
          {applied.hint}
          {applied.restart ? ' · Restarts grid' : ''}
          {applied.emitterName ? ` · ${applied.emitterName}` : ''}
        </small>
      )}
      {applied?.reason && <small>{applied.reason}</small>}
      {!available.length && reasons}
    </>
  );
}
