/**
 * Markdown through the member's inert parser (`lib/run/markdown.ts`): headings, lists, fenced
 * and inline code, paragraphs. File content is untrusted — agents write it and it renders on
 * the operator's logged-in origin — so every string is a React text child; links and images
 * stay the literal characters written. Same rules as `FileViewer.tsx`'s private renderer,
 * which the old Files tab keeps until it is replaced (UI-9).
 */
import type { ReactNode } from 'react';

import { parseQuestionMarkdown, type MdBlock } from '../../lib/run/markdown';

function inline(text: string, keyPrefix: string): ReactNode[] {
  return text
    .split('`')
    .map((part, index) =>
      index % 2 === 1 ? <code key={`${keyPrefix}-${index}`}>{part}</code> : part,
    );
}

function block(b: MdBlock, key: number): ReactNode {
  if (b.kind === 'heading') {
    const Heading = `h${Math.min(Math.max(b.level, 1), 6)}` as
      'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
    return <Heading key={key}>{inline(b.text, `h${key}`)}</Heading>;
  }
  if (b.kind === 'list') {
    return (
      <ul key={key}>
        {b.items.map((item, index) => (
          <li key={index}>{inline(item, `li${key}-${index}`)}</li>
        ))}
      </ul>
    );
  }
  if (b.kind === 'code') {
    return (
      <pre key={key}>
        <code>{b.text}</code>
      </pre>
    );
  }
  return <p key={key}>{inline(b.text, `p${key}`)}</p>;
}

export default function MarkdownBlocks({ text }: { text: string }) {
  return <>{parseQuestionMarkdown(text).map(block)}</>;
}
