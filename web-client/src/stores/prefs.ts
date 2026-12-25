/**
 * The one per-browser store (UI-5): exactly three `localStorage` keys, nothing else kept in
 * the browser. Every access is guarded — Safari with blocked cookies throws `SecurityError`
 * on touching `localStorage` itself, not only on `getItem` — and every value read is checked
 * against its list, so blocked, empty or garbage storage leaves the defaults and a working
 * page.
 *
 * The atoms start at the defaults and are never read from storage at import: SSR has no
 * `localStorage`. `startPrefs` loads them in the browser.
 */
import { atom, computed } from 'nanostores';

import { appliedValueSet } from '../lib/editor/editorTheme';

export const THEME_KEY = 'orch.theme';
export const PANES_KEY = 'orch.panes';
export const PANEL_TAB_KEY = 'orch.panel-tab';

export const THEMES = ['light', 'dark', 'system'] as const;
export const PANES = ['both', 'left', 'right'] as const;
export const PANEL_TABS = ['now', 'steps', 'history', 'files'] as const;

export type ThemePref = (typeof THEMES)[number];
export type Panes = (typeof PANES)[number];
export type PanelTab = (typeof PANEL_TABS)[number];

export const DEFAULTS: { theme: ThemePref; panes: Panes; panelTab: PanelTab } = {
  theme: 'system',
  panes: 'both',
  panelTab: 'now',
};

const PREFERS_LIGHT = '(prefers-color-scheme: light)';

export const $theme = atom<ThemePref>(DEFAULTS.theme);
export const $panes = atom<Panes>(DEFAULTS.panes);
export const $panelTab = atom<PanelTab>(DEFAULTS.panelTab);
export const $prefersLight = atom(false);
export const $appliedTheme = computed([$theme, $prefersLight], appliedValueSet);

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function valid<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    return valid(storage()?.getItem(key) ?? null, allowed, fallback);
  } catch {
    return fallback;
  }
}

function write(key: string, value: string): void {
  try {
    storage()?.setItem(key, value);
  } catch {
    // blocked or full storage: the in-memory value still applies for this page
  }
}

function applyTheme(theme: ThemePref): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme;
}

export function loadPrefs(): void {
  $theme.set(read(THEME_KEY, THEMES, DEFAULTS.theme));
  $panes.set(read(PANES_KEY, PANES, DEFAULTS.panes));
  $panelTab.set(read(PANEL_TAB_KEY, PANEL_TABS, DEFAULTS.panelTab));
}

export function setTheme(theme: ThemePref): void {
  write(THEME_KEY, theme);
  $theme.set(theme);
  applyTheme(theme);
}

export function setPanes(panes: Panes): void {
  write(PANES_KEY, panes);
  $panes.set(panes);
}

export function setPanelTab(tab: PanelTab): void {
  write(PANEL_TAB_KEY, tab);
  $panelTab.set(tab);
}

let running: (() => void) | null = null;

/** Load, apply, and follow other tabs and the computer's colour scheme; idempotent per page. */
export function startPrefs(win: Window = window): () => void {
  if (running) return running;

  loadPrefs();
  applyTheme($theme.get());

  const onStorage = (event: StorageEvent): void => {
    const all = event.key === null;
    if (all || event.key === THEME_KEY) {
      $theme.set(all ? DEFAULTS.theme : valid(event.newValue, THEMES, DEFAULTS.theme));
      applyTheme($theme.get());
    }
    if (all || event.key === PANES_KEY) {
      $panes.set(all ? DEFAULTS.panes : valid(event.newValue, PANES, DEFAULTS.panes));
    }
    if (all || event.key === PANEL_TAB_KEY) {
      $panelTab.set(all ? DEFAULTS.panelTab : valid(event.newValue, PANEL_TABS, DEFAULTS.panelTab));
    }
  };
  win.addEventListener('storage', onStorage);

  const query = typeof win.matchMedia === 'function' ? win.matchMedia(PREFERS_LIGHT) : null;
  const onMedia = (event: { matches: boolean }): void => $prefersLight.set(event.matches);
  if (query) {
    $prefersLight.set(query.matches);
    query.addEventListener('change', onMedia);
  }

  const stop = (): void => {
    win.removeEventListener('storage', onStorage);
    query?.removeEventListener('change', onMedia);
    if (running === stop) running = null;
  };
  running = stop;
  return stop;
}

/**
 * The pre-paint script for `<head>`: it runs before any bundle, so it is plain ES5 with no
 * imports, built from the key and values above so they live in one place.
 */
export function themeScript(): string {
  const key = JSON.stringify(THEME_KEY);
  const allowed = JSON.stringify(THEMES);
  const fallback = JSON.stringify(DEFAULTS.theme);
  return (
    `(function(){var t=${fallback};` +
    `try{var v=localStorage.getItem(${key});if(${allowed}.indexOf(v)!==-1)t=v;}catch(e){}` +
    `document.documentElement.setAttribute('data-theme',t);})();`
  );
}
