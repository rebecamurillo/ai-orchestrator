// @vitest-environment jsdom
/**
 * The F1 reader (orchestrator-ui-rebuild 4-3, AC4 AC6; EXPERIENCE § 6.4): frontmatter as one line
 * of properties, the title, Markdown through the inert renderer, source files as source.
 * Modules covered: `src/components/files/FileReader.tsx`, `src/components/files/FileReaderHead.tsx`,
 * `src/components/files/MarkdownBlocks.tsx`, `src/lib/files/frontmatter.ts`, `src/lib/files/reader.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import FileReader from '../../src/components/files/FileReader';
import FileReaderHead from '../../src/components/files/FileReaderHead';
import MarkdownBlocks from '../../src/components/files/MarkdownBlocks';
import { propertyItems, splitFrontmatter } from '../../src/lib/files/frontmatter';
import { isSource, readerCrumb, readerTitle } from '../../src/lib/files/reader';

const FOLDER = 'initiatives/familio';
const STORY = `${FOLDER}/epic-1-cycles/stories/1.2-cycle-list.md`;

const STORY_TEXT = [
  '---',
  'status: done',
  'size: L',
  'review_tier: M',
  'date: 2026-12-15',
  'baseline_revision: 9d0d6a63f97f180e8ce96439aca773509ee01e21',
  'context:',
  '  - AGENTS.md',
  '---',
  '# Cycle list',
  '',
  '## Tasks',
  '- one',
  '- two',
  '',
  '```',
  'make test',
  '```',
  '',
  'A paragraph with `code`.',
].join('\n');

afterEach(cleanup);

function reader(
  text: string,
  path = STORY,
  mode: 'rendered' | 'source' = 'rendered',
  diff = false,
) {
  return render(createElement(FileReader, { path, folder: FOLDER, text, diff, mode }));
}

describe('frontmatter', () => {
  it('splits top-level scalars and ignores lists, nested lines and empty values', () => {
    const { fields, body } = splitFrontmatter(
      '---\na: 1\nb: "quoted"\nc: \'single\'\nlist:\n  - x\n  nested: y\nempty:\n---\nbody',
    );
    expect(fields).toEqual({ a: '1', b: 'quoted', c: 'single' });
    expect(body).toBe('body');
  });

  it('no closing --- or no opening --- leaves the whole text as body', () => {
    expect(splitFrontmatter('---\na: 1\nbody')).toEqual({ fields: {}, body: '---\na: 1\nbody' });
    expect(splitFrontmatter('a: 1\n---\n')).toEqual({ fields: {}, body: 'a: 1\n---\n' });
  });

  it('property items in order, absent keys skipped', () => {
    expect(
      propertyItems({
        baseline_revision: '9d0d6a63f97f',
        date: '2026-12-15',
        review_tier: 'M',
        size: 'L',
        status: 'done',
      }),
    ).toEqual([
      { label: null, value: 'done', shown: 'done' },
      { label: 'size', value: 'L' },
      { label: 'review tier', value: 'M' },
      { label: null, value: '2026-12-15' },
      { label: 'baseline', value: '9d0d6a6' },
    ]);
    expect(propertyItems({ baseline: 'abcdefghij' })).toEqual([
      { label: 'baseline', value: 'abcdefg' },
    ]);
    expect(propertyItems({})).toEqual([]);
  });
});

describe('reader helpers', () => {
  it('title from frontmatter, else the first # heading, else the file name', () => {
    expect(readerTitle({ title: 'T' }, '# H\nx', 'a/b.md')).toEqual({ title: 'T', body: '# H\nx' });
    expect(readerTitle({}, 'intro\n# H\nx', 'a/b.md')).toEqual({ title: 'H', body: 'intro\nx' });
    expect(readerTitle({}, 'x', 'a/b.md')).toEqual({ title: 'b.md', body: 'x' });
  });

  it('a # line inside a code fence is neither the title nor removed', () => {
    const body = '```sh\n# install\nmake\n```\n# Real';
    expect(readerTitle({}, body, 'a/b.md')).toEqual({
      title: 'Real',
      body: '```sh\n# install\nmake\n```',
    });
    expect(readerTitle({}, '```\n# only\n```', 'a/b.md').title).toBe('b.md');
  });

  it('crumb: group, kind, id', () => {
    expect(readerCrumb(FOLDER, STORY)).toEqual(['epic-1-cycles', 'Stories', '1.2']);
    expect(readerCrumb(FOLDER, `${FOLDER}/PRD.md`)).toEqual(['Planning', 'PRD.md']);
    expect(readerCrumb(FOLDER, `${FOLDER}/.auto/intake-01-gate.md`)).toEqual([
      'Planning',
      'agent working files',
      'intake-01-gate.md',
    ]);
    expect(readerCrumb(FOLDER, `${FOLDER}/epic-1-cycles/stories/.auto/1.2-01-plan.md`)).toEqual([
      'epic-1-cycles',
      'agent working files',
      '1.2-01-plan.md',
    ]);
    expect(readerCrumb(FOLDER, `${FOLDER}/epic-1-cycles/SPEC.md`)).toEqual([
      'epic-1-cycles',
      'SPEC.md',
    ]);
    expect(isSource('a.yaml')).toBe(true);
    expect(isSource('a.md')).toBe(false);
  });
});

describe('FileReader', () => {
  it('frontmatter as one properties line, title, and the body rendered', () => {
    reader(STORY_TEXT);
    const props = screen.getByTestId('fr-props');
    expect(props.querySelector('[data-state="done"] .state-mark')).toBeTruthy();
    expect(props.textContent).toContain('done');
    expect(props.textContent).toContain('size L');
    expect(props.textContent).toContain('review tier M');
    expect(props.textContent).toContain('2026-12-15');
    expect(props.textContent).toContain('baseline 9d0d6a6');
    expect(props.textContent).not.toContain('9d0d6a63');
    expect(screen.getByRole('heading', { level: 1, name: 'Cycle list' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Tasks' })).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['one', 'two']);
    const body = screen.getByTestId('file-reader');
    expect(body.querySelector('pre code')!.textContent).toBe('make test');
    expect(body.querySelector('p code')!.textContent).toBe('code');
    expect(body.textContent).not.toContain('status: done');
    expect(body.textContent).not.toContain('---');
    expect(screen.getByTestId('fr-crumb').textContent).toContain('Stories');
  });

  it('Source shows the whole text in a pre; a yaml file and a diff render as source', () => {
    reader(STORY_TEXT, STORY, 'source');
    expect(screen.getByTestId('file-reader').querySelector('pre')!.textContent).toBe(STORY_TEXT);
    expect(screen.queryByRole('heading')).toBeNull();
    cleanup();
    reader('a: 1\nb: [2]', `${FOLDER}/epics.yaml`);
    expect(screen.getByTestId('file-reader').querySelector('pre')!.textContent).toBe(
      'a: 1\nb: [2]',
    );
    cleanup();
    reader('+added', STORY, 'rendered', true);
    expect(screen.getByTestId('file-reader').querySelector('pre')!.textContent).toBe('+added');
  });

  it('writtenBy and footer slots render', () => {
    render(
      createElement(FileReader, {
        path: STORY,
        folder: FOLDER,
        text: '# T',
        diff: false,
        mode: 'rendered',
        writtenBy: createElement('span', null, 'written by Build'),
        footer: createElement('p', null, 'the footer'),
      }),
    );
    expect(screen.getByTestId('fr-props').textContent).toContain('written by Build');
    expect(screen.getByText('the footer')).toBeTruthy();
  });

  it('untrusted markdown renders inert', () => {
    const hostile = [
      '# Hostile',
      '<script>alert(1)</script>',
      '',
      '[x](javascript:alert(1))',
      '',
      '![i](http://h/i.png)',
      '',
      '- <img src=x onerror=alert(1)>',
    ].join('\n');
    reader(hostile);
    const body = screen.getByTestId('file-reader');
    expect(body.querySelector('script')).toBeNull();
    expect(body.querySelector('a')).toBeNull();
    expect(body.querySelector('img')).toBeNull();
    expect(body.textContent).toContain('<script>alert(1)</script>');
    expect(body.textContent).toContain('[x](javascript:alert(1))');
    expect(body.textContent).toContain('![i](http://h/i.png)');
    render(createElement(MarkdownBlocks, { text: '<script>x</script>\n# <b>h</b>' }));
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('b')).toBeNull();

    const dir = join(__dirname, '../../src/components/files');
    for (const name of readdirSync(dir))
      expect(readFileSync(join(dir, name), 'utf8'), name).not.toContain('dangerouslySetInnerHTML');
  });
});

describe('FileReaderHead', () => {
  it('address, copy link, modes, download and the ⋯ menu', () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const onMode = vi.fn();
    const onDownload = vi.fn();
    const onEdit = vi.fn();
    const { rerender } = render(
      createElement(FileReaderHead, {
        address: '/initiatives/i/files/a.md',
        mode: 'rendered',
        diff: false,
        onMode,
        onDownload,
        onEdit,
        extra: createElement('a', { href: '/x' }, 'Whole initiative ›'),
      }),
    );
    expect(screen.getByText('/initiatives/i/files/a.md').tagName).toBe('CODE');
    fireEvent.click(screen.getByRole('button', { name: 'copy link' }));
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/initiatives/i/files/a.md`);
    expect(screen.getByRole('button', { name: 'Rendered' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(onMode).toHaveBeenCalledWith('source');
    fireEvent.click(screen.getByRole('button', { name: 'download' }));
    expect(onDownload).toHaveBeenCalled();
    const more = screen.getByRole('button', { name: '⋯' });
    expect(more.getAttribute('aria-haspopup')).toBe('menu');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('link', { name: 'Whole initiative ›' })).toBeTruthy();

    rerender(
      createElement(FileReaderHead, {
        address: '/runs/r/files/a.md?diff=1',
        mode: 'rendered',
        diff: true,
        onMode,
        onDownload: undefined,
      }),
    );
    expect(screen.getByRole('button', { name: 'Diff' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'download' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: '⋯' }));
    expect(screen.getByRole('menu').textContent).toBe('No action on this file.');
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
});
