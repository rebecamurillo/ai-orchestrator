/**
 * One CodeMirror theme per value set of `tokens.css` (UI-2), switched with the page's
 * `data-theme`. Every colour is a CSS variable, so the colours follow the page by themselves;
 * the `dark` flag is what switches CodeMirror's own base defaults (selection, cursor).
 */
import { Compartment, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

export type ValueSet = 'dark' | 'light';

const PREFERS_LIGHT = '(prefers-color-scheme: light)';

/** The set `tokens.css` applies for a `data-theme` value; dark is the CSS default. */
export function appliedValueSet(theme: string | null, prefersLight: boolean): ValueSet {
  if (theme === 'light') return 'light';
  if (theme === 'system' && prefersLight) return 'light';
  return 'dark';
}

const SPEC = {
  '&': {
    color: 'var(--color-text)',
    backgroundColor: 'var(--color-surface)',
    fontFamily: 'var(--font-mono)',
    fontSize: 'var(--type-command)',
  },
  '.cm-content': { caretColor: 'var(--color-accent)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)' },
  '.cm-gutters': {
    backgroundColor: 'var(--color-surface-rail)',
    color: 'var(--color-text-tertiary)',
    border: 'none',
  },
  '.cm-yaml-key': { color: 'var(--color-text-secondary)' },
  '.cm-yaml-accent': { color: 'var(--color-accent)' },
  '.cm-yaml-step-active': { backgroundColor: 'var(--color-surface-raised)' },
};

export const editorThemes: Record<ValueSet, Extension> = {
  dark: EditorView.theme(SPEC, { dark: true }),
  light: EditorView.theme(SPEC, { dark: false }),
};

function prefersLightQuery(): MediaQueryList | null {
  return typeof matchMedia === 'function' ? matchMedia(PREFERS_LIGHT) : null;
}

function currentValueSet(): ValueSet {
  if (typeof document === 'undefined') return 'dark';
  const theme = document.documentElement.getAttribute('data-theme');
  return appliedValueSet(theme, prefersLightQuery()?.matches ?? false);
}

/** The theme of one editor; each call owns its compartment, so two editors never share one. */
export function editorTheme(): Extension {
  const compartment = new Compartment();
  let applied = currentValueSet();

  const follower = ViewPlugin.define((view) => {
    const sync = (): void => {
      const next = currentValueSet();
      if (next === applied) return;
      applied = next;
      view.dispatch({ effects: compartment.reconfigure(editorThemes[next]) });
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    const query = prefersLightQuery();
    query?.addEventListener('change', sync);
    return {
      destroy(): void {
        observer.disconnect();
        query?.removeEventListener('change', sync);
      },
    };
  });

  return [compartment.of(editorThemes[applied]), follower];
}
