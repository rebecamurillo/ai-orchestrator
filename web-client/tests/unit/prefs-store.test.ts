// @vitest-environment jsdom
/**
 * The per-browser store (UI-5): three `localStorage` keys, every access guarded, every value
 * validated against its list, and changes from another tab or from the computer's colour
 * scheme applied without a reload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  $appliedTheme,
  $panelTab,
  $panes,
  $prefersLight,
  $theme,
  DEFAULTS,
  PANEL_TAB_KEY,
  PANES_KEY,
  THEME_KEY,
  loadPrefs,
  setPanelTab,
  setPanes,
  setTheme,
  startPrefs,
} from '../../src/stores/prefs';

let stop: (() => void) | null = null;

function resetAtoms(): void {
  $theme.set(DEFAULTS.theme);
  $panes.set(DEFAULTS.panes);
  $panelTab.set(DEFAULTS.panelTab);
  $prefersLight.set(false);
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  resetAtoms();
});

afterEach(() => {
  stop?.();
  stop = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

function expectDefaults(): void {
  expect($theme.get()).toBe('system');
  expect($panes.get()).toBe('both');
  expect($panelTab.get()).toBe('now');
}

function storageEvent(key: string | null, newValue: string | null): StorageEvent {
  return new StorageEvent('storage', { key, newValue });
}

it('names exactly the three keys', () => {
  expect([THEME_KEY, PANES_KEY, PANEL_TAB_KEY]).toEqual([
    'orch.theme',
    'orch.panes',
    'orch.panel-tab',
  ]);
});

it('loads the defaults from empty storage', () => {
  loadPrefs();
  expectDefaults();
});

it('loads valid stored values for all three keys', () => {
  localStorage.setItem('orch.theme', 'light');
  localStorage.setItem('orch.panes', 'left');
  localStorage.setItem('orch.panel-tab', 'files');

  loadPrefs();

  expect($theme.get()).toBe('light');
  expect($panes.get()).toBe('left');
  expect($panelTab.get()).toBe('files');
});

it('setters write the exact key and value; setTheme also sets data-theme', () => {
  setTheme('dark');
  setPanes('right');
  setPanelTab('history');

  expect(localStorage.getItem('orch.theme')).toBe('dark');
  expect(localStorage.getItem('orch.panes')).toBe('right');
  expect(localStorage.getItem('orch.panel-tab')).toBe('history');
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  expect($theme.get()).toBe('dark');
  expect($panes.get()).toBe('right');
  expect($panelTab.get()).toBe('history');
  expect(localStorage.length).toBe(3);
});

describe('blocked storage (AC1)', () => {
  it('getItem and setItem throwing yield defaults, and setters still update the atoms', () => {
    localStorage.setItem('orch.theme', 'light');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    loadPrefs();
    expectDefaults();

    expect(() => setTheme('light')).not.toThrow();
    expect(() => setPanes('left')).not.toThrow();
    expect(() => setPanelTab('steps')).not.toThrow();
    expect($theme.get()).toBe('light');
    expect($panes.get()).toBe('left');
    expect($panelTab.get()).toBe('steps');
  });

  it('localStorage throwing on access yields defaults, and setters do not throw', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    try {
      loadPrefs();
      expectDefaults();

      expect(() => setTheme('dark')).not.toThrow();
      expect(() => setPanes('right')).not.toThrow();
      expect(() => setPanelTab('files')).not.toThrow();
      expect($theme.get()).toBe('dark');
      expect($panes.get()).toBe('right');
      expect($panelTab.get()).toBe('files');

      stop = startPrefs(window);
      expect($theme.get()).toBe('system');
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});

describe('startPrefs', () => {
  it('loads the stored values and applies data-theme', () => {
    localStorage.setItem('orch.theme', 'dark');

    stop = startPrefs(window);

    expect($theme.get()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('defaults to the window global', () => {
    localStorage.setItem('orch.theme', 'light');

    stop = startPrefs();

    expect($theme.get()).toBe('light');
  });

  it('applies a theme change from another tab without reload (AC3)', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    localStorage.setItem('orch.theme', 'dark');
    stop = startPrefs(window);

    window.dispatchEvent(storageEvent('orch.theme', 'light'));

    expect($theme.get()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('applies panes and panel-tab changes from another tab', () => {
    stop = startPrefs(window);

    window.dispatchEvent(storageEvent('orch.panes', 'right'));
    window.dispatchEvent(storageEvent('orch.panel-tab', 'steps'));

    expect($panes.get()).toBe('right');
    expect($panelTab.get()).toBe('steps');
    expect(document.documentElement.getAttribute('data-theme')).toBe('system');
  });

  it('ignores storage events for other keys', () => {
    localStorage.setItem('orch.theme', 'dark');
    stop = startPrefs(window);

    window.dispatchEvent(storageEvent('something.else', 'light'));

    expect($theme.get()).toBe('dark');
  });

  it('is idempotent: a second start returns the first stop function', () => {
    stop = startPrefs(window);
    const again = startPrefs(window);

    expect(again).toBe(stop);
  });

  it('stop removes the storage listener and allows a fresh start', () => {
    stop = startPrefs(window);
    stop();

    window.dispatchEvent(storageEvent('orch.theme', 'light'));
    expect($theme.get()).toBe('system');

    const next = startPrefs(window);
    expect(next).not.toBe(stop);
    stop = next;
  });

  it('does not throw when the window has no matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(() => {
      stop = startPrefs(window);
    }).not.toThrow();
    expect($prefersLight.get()).toBe(false);
  });
});

describe('the computer colour scheme (AC4)', () => {
  type Listener = (event: { matches: boolean }) => void;
  let media: {
    matches: boolean;
    listener: Listener | null;
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    media = {
      matches: false,
      listener: null,
      addEventListener: vi.fn((_: string, listener: Listener) => {
        media.listener = listener;
      }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => {
        expect(query).toBe('(prefers-color-scheme: light)');
        return media;
      }),
    );
  });

  it('under system, a computer change to light changes the applied theme', () => {
    stop = startPrefs(window);
    setTheme('system');
    expect($appliedTheme.get()).toBe('dark');

    media.matches = true;
    media.listener!({ matches: true });

    expect($appliedTheme.get()).toBe('light');
  });

  it('reads the initial media state on start', () => {
    media.matches = true;
    stop = startPrefs(window);

    expect($prefersLight.get()).toBe(true);
    expect($appliedTheme.get()).toBe('light');
  });

  it('light and dark ignore the media', () => {
    stop = startPrefs(window);

    setTheme('dark');
    media.listener!({ matches: true });
    expect($appliedTheme.get()).toBe('dark');

    setTheme('light');
    media.listener!({ matches: false });
    expect($appliedTheme.get()).toBe('light');
  });

  it('stop removes the media listener', () => {
    stop = startPrefs(window);
    const listener = media.listener;
    stop();
    stop = null;

    expect(media.removeEventListener).toHaveBeenCalledWith('change', listener);
  });
});

describe('fallbacks (AC6)', () => {
  it('invalid and cleared values fall back to defaults', () => {
    for (const garbage of ['blue', '', 'LIGHT']) {
      localStorage.setItem('orch.theme', garbage);
      localStorage.setItem('orch.panes', garbage);
      localStorage.setItem('orch.panel-tab', garbage);
      loadPrefs();
      expectDefaults();
    }

    localStorage.setItem('orch.theme', 'light');
    localStorage.setItem('orch.panes', 'left');
    localStorage.setItem('orch.panel-tab', 'files');
    loadPrefs();
    localStorage.removeItem('orch.theme');
    localStorage.removeItem('orch.panes');
    localStorage.removeItem('orch.panel-tab');
    loadPrefs();
    expectDefaults();

    stop = startPrefs(window);
    setTheme('dark');
    setPanes('left');
    setPanelTab('files');
    window.dispatchEvent(storageEvent('orch.theme', null));
    window.dispatchEvent(storageEvent('orch.panes', null));
    window.dispatchEvent(storageEvent('orch.panel-tab', null));
    expectDefaults();
    expect(document.documentElement.getAttribute('data-theme')).toBe('system');

    window.dispatchEvent(storageEvent('orch.theme', 'blue'));
    expect($theme.get()).toBe('system');

    setTheme('light');
    setPanes('right');
    setPanelTab('history');
    window.dispatchEvent(storageEvent(null, null));
    expectDefaults();
    expect(document.documentElement.getAttribute('data-theme')).toBe('system');
  });
});
