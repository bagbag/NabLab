const interactive =
  'button,input,select,textarea,canvas,[role="button"],[role="slider"],[role="treeitem"],[data-edit-control]';
let currentEvent: Event | undefined;
let explicitOrigin: string | undefined;

function controlFor(event: Event): HTMLElement | null {
  return event.target instanceof Element ? event.target.closest<HTMLElement>(interactive) : null;
}

function identity(element: HTMLElement): string {
  return (element.dataset.editOriginId ??= crypto.randomUUID());
}

/** Capture user events; identity is assigned only if the event synchronously produces an edit. */
export function trackEditOrigins(): () => void {
  const capture = (event: Event) => {
    currentEvent = event;
  };
  const types = [
    'click',
    'input',
    'change',
    'blur',
    'keydown',
    'keyup',
    'pointerdown',
    'pointermove',
    'pointerup',
  ];
  types.forEach((type) => document.addEventListener(type, capture, true));
  return () => {
    types.forEach((type) => document.removeEventListener(type, capture, true));
    currentEvent = undefined;
    explicitOrigin = undefined;
  };
}

export function currentEditOrigin(): string | undefined {
  if (explicitOrigin) {
    return explicitOrigin;
  }
  if (!currentEvent || currentEvent.eventPhase === Event.NONE) {
    return undefined;
  }
  const control = controlFor(currentEvent);
  return control ? identity(control) : undefined;
}

/** Carry an input's origin across an intentional debounce. */
export function withEditOrigin<T>(origin: string | undefined, action: () => T): T {
  const previous = explicitOrigin;
  explicitOrigin = origin;
  try {
    return action();
  } finally {
    explicitOrigin = previous;
  }
}

export function flashRefusedEditOrigins(ids: readonly string[]): void {
  for (const id of new Set(ids)) {
    const control = document.querySelector<HTMLElement>(`[data-edit-origin-id="${CSS.escape(id)}"]`);
    if (!control) {
      continue;
    }
    control.classList.add('edit-refused');
    setTimeout(() => control.classList.remove('edit-refused'), 2000);
  }
}
