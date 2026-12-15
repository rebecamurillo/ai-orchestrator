// @vitest-environment jsdom
/**
 * One CodeMirror theme per value set, switched with the page's `data-theme` (UI-2, AC5). The
 * colours themselves are `tokens.css` variables; what the switch changes is CodeMirror's own
 * `dark` flag, observed here through the `EditorView.darkTheme` facet.
 */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appliedValueSet, editorTheme, editorThemes } from '../../src/lib/editor/editorTheme';

describe('appliedValueSet', () => {
  it.each([
    ['light', false, 'light'],
    ['light', true, 'light'],
    ['dark', true, 'dark'],
    ['system', true, 'light'],
    ['system', false, 'dark'],
    [null, true, 'dark'],
    ['garbage', true, 'dark'],
  ] as const)('data-theme %s, prefers light %s → %s', (theme, prefersLight, expected) => {
    expect(appliedValueSet(theme, prefersLight)).toBe(expected);
  });
});

it('has one theme per value set', () => {
  expect(editorThemes.dark).not.toBe(editorThemes.light);
});

type Listener = () => void;

describe('editorTheme() in a mounted editor', () => {
  let media: {
    matches: boolean;
    listener: Listener | null;
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
  };
  let view: EditorView | null = null;

  const microtask = () => new Promise<void>((resolve) => queueMicrotask(resolve));
  const dark = () => view!.state.facet(EditorView.darkTheme);

  function mount(): EditorView {
    view = new EditorView({
      state: EditorState.create({ doc: 'a: 1', extensions: [editorTheme()] }),
      parent: document.body,
    });
    return view;
  }

  beforeEach(() => {
    delete document.documentElement.dataset.theme;
    media = {
      matches: false,
      listener: null,
      addEventListener: vi.fn((_: string, listener: Listener) => {
        media.listener = listener;
      }),
      removeEventListener: vi.fn(),
    };
    // CodeMirror asks for its own `print` query; only the colour-scheme query is this module's
    const other = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => (query === '(prefers-color-scheme: light)' ? media : other)),
    );
  });

  afterEach(() => {
    view?.destroy();
    view = null;
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.theme;
  });

  it('starts dark with no data-theme, then follows data-theme="light"', async () => {
    mount();
    expect(dark()).toBe(true);

    document.documentElement.dataset.theme = 'light';
    await microtask();
    expect(dark()).toBe(false);

    document.documentElement.dataset.theme = 'dark';
    await microtask();
    expect(dark()).toBe(true);
  });

  it('starts light when the page already says light', () => {
    document.documentElement.dataset.theme = 'light';
    mount();

    expect(dark()).toBe(false);
  });

  it('under data-theme="system" follows the colour-scheme media query', async () => {
    document.documentElement.dataset.theme = 'system';
    mount();
    expect(dark()).toBe(true);

    media.matches = true;
    media.listener!();
    expect(dark()).toBe(false);

    media.matches = false;
    media.listener!();
    expect(dark()).toBe(true);
  });

  it('dispatches nothing when the applied set did not change', async () => {
    mount();
    const dispatch = vi.spyOn(view!, 'dispatch');

    document.documentElement.dataset.theme = 'garbage';
    await microtask();
    media.listener!();

    expect(dispatch).not.toHaveBeenCalled();
  });

  it('stops listening when the editor is destroyed', async () => {
    mount();
    const listener = media.listener;
    view!.destroy();

    expect(media.removeEventListener).toHaveBeenCalledWith('change', listener);

    const destroyed = view!;
    view = null;
    document.documentElement.dataset.theme = 'light';
    await microtask();
    expect(destroyed.state.facet(EditorView.darkTheme)).toBe(true);
  });

  it('gives each editor its own compartment', async () => {
    const first = mount();
    view = null;
    const second = mount();

    document.documentElement.dataset.theme = 'light';
    await microtask();

    expect(first.state.facet(EditorView.darkTheme)).toBe(false);
    expect(second.state.facet(EditorView.darkTheme)).toBe(false);
    first.destroy();
  });
});

describe('editorTheme() without a DOM', () => {
  it('builds a state with the dark set when matchMedia is undefined', () => {
    vi.stubGlobal('matchMedia', undefined);
    try {
      const state = EditorState.create({ extensions: [editorTheme()] });
      expect(state.facet(EditorView.darkTheme)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
