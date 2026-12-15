/**
 * The file editor of the run's files (6.3, FR-19, FR-23, UX-DR9): `FileEditor` is prop-driven,
 * so its rendered markup is asserted outright with `renderToStaticMarkup`.
 * Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — `ArtifactsTree`, `FileViewer` and
 * `ArtifactsPanel` are deleted with the old Files tab; their describes are replaced by F1's
 * `files-filter.test.tsx`, `files-solo.test.tsx`, `file-reader.test.tsx` and the left-pane reader
 * e2e in `run-detail-artifacts.spec.ts`.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import FileEditor from '../../../src/components/run/FileEditor';

const FOLDER = 'specs/gates';

describe('FileEditor', () => {
  function render(overrides: Partial<Parameters<typeof FileEditor>[0]> = {}): string {
    return renderToStaticMarkup(
      createElement(FileEditor, {
        path: `${FOLDER}/SPEC.md`,
        initialContent: '# Gates spec\n',
        branch: 'epics/gates',
        saving: false,
        error: null,
        onSave: () => {},
        onCancel: () => {},
        ...overrides,
      }),
    );
  }

  it('carries the wf-editor, wf-editor-save and wf-editor-hint testids', () => {
    const markup = render();
    expect(markup).toContain('data-testid="wf-editor"');
    expect(markup).toContain('data-testid="wf-editor-save"');
    expect(markup).toContain('data-testid="wf-editor-hint"');
  });

  it('the hint names the exact commit message and the branch', () => {
    expect(render()).toContain(
      'saved as commit &quot;spec: operator edit (orchestrator)&quot; on epics/gates',
    );
  });

  it('the textarea opens holding the file’s own current text', () => {
    expect(render()).toContain('# Gates spec');
  });

  it('the Save control disables while a save is in flight', () => {
    const markup = render({ saving: true });
    const save = markup.slice(markup.indexOf('data-testid="wf-editor-save"') - 40);
    expect(save.slice(0, 120)).toContain('disabled=""');
  });

  it('shows the error text when a save was refused', () => {
    const markup = render({
      error: { type: 'about:blank', title: 'conflict', status: 409, detail: 'planned at abc' },
    });
    expect(markup).toContain('planned at abc');
  });
});
