/**
 * Binds the server-rendered theme radios (`ThemeControl.astro`) to the prefs store: the store
 * sets `checked`, a radio change calls `setTheme`.
 */
import { $theme, setTheme, THEMES, type ThemePref } from '../stores/prefs';

function isTheme(value: string): value is ThemePref {
  return (THEMES as readonly string[]).includes(value);
}

export function bindThemeControl(root: HTMLElement | null): () => void {
  if (!root) return () => {};

  const radios = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"][name="theme"]')];
  const onChange = (event: Event): void => {
    const value = (event.currentTarget as HTMLInputElement).value;
    if (isTheme(value)) setTheme(value);
  };
  for (const radio of radios) radio.addEventListener('change', onChange);

  const unsubscribe = $theme.subscribe((theme) => {
    for (const radio of radios) radio.checked = radio.value === theme;
  });

  return () => {
    unsubscribe();
    for (const radio of radios) radio.removeEventListener('change', onChange);
  };
}
