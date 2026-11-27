/** Drives the Show chooser through its DOM controls for mounted application tests. */
export function showPicker(host: HTMLElement) {
  const trigger = host.querySelector<HTMLButtonElement>('button[role="combobox"][aria-label="Show"]');
  const id = trigger?.getAttribute('aria-controls');
  const list = id && host.querySelector<HTMLElement>(`[id="${id}"]`);
  if (!trigger || !list) {
    throw Error('Missing Show chooser');
  }
  const options = Array.from(list.querySelectorAll<HTMLButtonElement>('button[role="option"]'));
  const open = () => {
    if (!list.matches(':popover-open')) {
      trigger.click();
    }
  };
  return {
    options,
    value: options.find((option) => option.getAttribute('aria-selected') === 'true')?.value,
    label: trigger.textContent,
    open,
    choose(value: string) {
      const target = options.find((option) => option.value === value && !option.disabled);
      if (!target) {
        throw Error(`Show option '${value}' is unavailable`);
      }
      open();
      target.click();
    },
  };
}
