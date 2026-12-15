/**
 * The F1 reader body at both scopes (EXPERIENCE § 6.4): crumb, title, the frontmatter as one
 * line of properties, then the Markdown body; source files, Source and a diff as a `<pre>`.
 */
import type { ReactNode } from 'react';

import { propertyItems, splitFrontmatter } from '../../lib/files/frontmatter';
import { isSource, readerCrumb, readerTitle } from '../../lib/files/reader';
import StateBadge from '../state/StateBadge';
import MarkdownBlocks from './MarkdownBlocks';

export type ReaderMode = 'rendered' | 'source';

interface Props {
  path: string;
  folder: string;
  text: string;
  diff: boolean;
  mode: ReaderMode;
  writtenBy?: ReactNode;
  footer?: ReactNode;
}

function Rendered({ path, folder, text, writtenBy }: Omit<Props, 'diff' | 'mode' | 'footer'>) {
  const { fields, body: rest } = splitFrontmatter(text);
  const { title, body } = readerTitle(fields, rest, path);
  const items = propertyItems(fields);
  return (
    <>
      <p className="fr-crumb" data-testid="fr-crumb">
        {readerCrumb(folder, path).join(' › ')}
      </p>
      <h1 className="fr-title">{title}</h1>
      {items.length > 0 || writtenBy ? (
        <p className="fr-props" data-testid="fr-props">
          {items.map((item, index) =>
            item.shown !== undefined ? (
              <StateBadge key={index} shown={item.shown} />
            ) : (
              <span key={index} className="fr-prop">
                {item.label ? `${item.label} ${item.value}` : item.value}
              </span>
            ),
          )}
          {writtenBy ? <span className="fr-prop">{writtenBy}</span> : null}
        </p>
      ) : null}
      <MarkdownBlocks text={body} />
    </>
  );
}

export default function FileReader({ path, folder, text, diff, mode, writtenBy, footer }: Props) {
  const asSource = diff || mode === 'source' || isSource(path);
  return (
    <div className="fr-reader" data-testid="file-reader">
      {asSource ? (
        <pre>{text}</pre>
      ) : (
        <Rendered path={path} folder={folder} text={text} writtenBy={writtenBy} />
      )}
      {footer}
    </div>
  );
}
