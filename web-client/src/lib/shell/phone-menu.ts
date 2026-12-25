/** The phone top bar's Menu (≤ 760 px): opens the rail over the page; Esc or the button closes it. */
export function bindPhoneMenu(
  shell: HTMLElement | null,
  button: HTMLButtonElement | null,
): () => void {
  if (!shell || !button) return () => {};

  const isOpen = () => shell.getAttribute('data-menu') === 'open';
  const set = (open: boolean): void => {
    if (open) shell.setAttribute('data-menu', 'open');
    else shell.removeAttribute('data-menu');
    button.setAttribute('aria-expanded', String(open));
  };
  const onClick = (): void => set(!isOpen());
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !isOpen()) return;
    set(false);
    button.focus();
  };

  button.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeydown);
  return () => {
    button.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKeydown);
  };
}
