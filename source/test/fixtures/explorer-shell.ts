/** Opens a rail panel, or leaves it open: a second click on the same tab would close it. */
export function openPanel(name: 'Objects' | 'Look' | 'Physics' | 'Measure' | 'Engine') {
  const tab = document.querySelector<HTMLElement>(`[role="tab"][aria-label="${name}"]`)!;
  if (tab.getAttribute('aria-selected') !== 'true') {
    tab.click();
  }
}

/** Picks a tool by its hotkey, so a test does not depend on whether its button is in the bar or under More. */
export function pickTool(key: string) {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/** One slice, by its hotkey; the button is under More playback. */
export function stepOnce() {
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: ' ', shiftKey: true, bubbles: true, cancelable: true }),
  );
}

/** Opens the popover that holds the less used tools and the zoom controls. */
export function openMoreTools() {
  document.querySelector<HTMLElement>('[aria-label="More tools"]')!.click();
}
