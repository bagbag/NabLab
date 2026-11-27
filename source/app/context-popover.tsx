import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef } from 'preact/hooks';

export function placeControlPopover(popup: HTMLElement, anchor: HTMLElement) {
  const bounds = anchor.getBoundingClientRect();
  const margin = 12;
  const availableAbove = bounds.top - margin * 2;
  const availableBelow = innerHeight - bounds.bottom - margin * 2;
  popup.style.maxHeight = '';
  const above = popup.offsetHeight > availableBelow && availableAbove > availableBelow;
  popup.style.maxHeight = `${Math.max(0, above ? availableAbove : availableBelow)}px`;
  const width = popup.offsetWidth;
  popup.style.left = `${Math.max(margin, Math.min(bounds.left, innerWidth - margin - width))}px`;
  popup.style.top = `${above ? bounds.top - margin - popup.offsetHeight : bounds.bottom + margin}px`;
}

export function ContextPopover({
  label,
  tool,
  anchor,
  openInitially = false,
  children,
}: {
  label: string;
  tool: string;
  anchor?: ComponentChildren;
  openInitially?: boolean;
  children: ComponentChildren;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const place = () => {
    if (!popup.current?.matches(':popover-open') || !trigger.current) {
      return;
    }
    placeControlPopover(popup.current, trigger.current);
  };
  useEffect(() => {
    if (popup.current?.matches(':popover-open')) {
      popup.current.hidePopover();
    }
  }, [tool]);
  useEffect(() => {
    if (openInitially) {
      trigger.current?.click();
    }
  }, [openInitially]);
  useEffect(() => {
    window.addEventListener('resize', place);
    const observer = new ResizeObserver(place);
    if (popup.current) {
      observer.observe(popup.current);
    }
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, []);
  return (
    <>
      <button
        ref={trigger}
        type='button'
        popovertarget={id}
        aria-label={anchor ? label : undefined}
        class={anchor ? 'explorer-popover-anchor' : undefined}
      >
        {anchor ?? `${label} ▾`}
      </button>
      <div
        ref={popup}
        id={id}
        popover='auto'
        class='main-controls explorer-context-popover'
        role='dialog'
        aria-label={label}
        onToggle={() => {
          if (popup.current?.matches(':popover-open')) {
            place();
            popup.current
              .querySelector<HTMLElement>(
                'input:not(:disabled), select:not(:disabled), button:not(:disabled)',
              )
              ?.focus({ preventScroll: true });
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            popup.current?.hidePopover();
            trigger.current?.focus({ preventScroll: true });
          }
        }}
      >
        {children}
      </div>
    </>
  );
}
