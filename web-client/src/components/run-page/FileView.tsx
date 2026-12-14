/**
 * The file view in the run page's left pane (EXPERIENCE § 4.7, § 6.4; ARCHITECTURE.md § 3 T-3):
 * one file of the run read through `GET /runs/{id}/files?path=`, read on mount and on a path
 * change only (a file is not live). A refused address is never read. `diff=1` is asked only for
 * a path the stopped run recorded as protected; the API answers 403 for any other.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { canEditFile, isFile, isListFile, readOnlyLine } from '../../lib/run/artifacts';
import type { RunDetailOut } from '../../lib/run/detail';
import { fileAddress, freedFileText, offersDiff, REFUSED_FILE_TEXT } from '../../lib/run/file-path';
import type { LeftView } from '../../lib/run/left-address';
import { isFreedLog } from '../../lib/run/now';
import FileEditor from '../run/FileEditor';
import FileViewer from '../run/FileViewer';
import ReadFailed from './ReadFailed';
import { LeftHead } from './StepView';

type ProblemDetail = components['schemas']['ProblemDetail'];

interface Props {
  runId: string;
  detail: RunDetailOut;
  view: Extract<LeftView, { kind: 'file' } | { kind: 'refused' }>;
  paneControls: ReactNode;
}

type Read =
  | { kind: 'loading' }
  | { kind: 'ok'; text: string; diff: boolean }
  | { kind: 'failed'; status: number | null; at: Date };

type Mode = 'rendered' | 'source';

function download(path: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = path.split('/').at(-1) ?? 'file';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function FileView({ runId, detail, view, paneControls }: Props) {
  const path = view.kind === 'file' ? view.path : null;
  // decided once: after the stop is resolved the API refuses the diff, and the diff already
  // read stays on screen
  const [diff] = useState(() => view.kind === 'file' && view.diff && offersDiff(detail, view.path));
  const [read, setRead] = useState<Read>({ kind: 'loading' });
  const [mode, setMode] = useState<Mode>('rendered');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<ProblemDetail | null>(null);
  const reads = useRef(0);

  async function readFile(): Promise<void> {
    if (path === null) return;
    const mine = ++reads.current;
    try {
      const { data, response } = await api.GET('/runs/{run_id}/files', {
        params: { path: { run_id: runId }, query: diff ? { path, diff: true } : { path } },
      });
      if (mine !== reads.current) return;
      if (data && 'diff' in data) setRead({ kind: 'ok', text: data.diff, diff: true });
      else if (data && isFile(data)) setRead({ kind: 'ok', text: data.content, diff: false });
      else setRead({ kind: 'failed', status: response.status, at: new Date() });
    } catch {
      if (mine === reads.current) setRead({ kind: 'failed', status: null, at: new Date() });
    }
  }

  useEffect(() => {
    setRead({ kind: 'loading' });
    setMode('rendered');
    setEditing(false);
    void readFile();
  }, [runId, path, diff]);

  async function save(text: string): Promise<void> {
    if (path === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      const { data, error } = await api.PUT('/runs/{run_id}/files', {
        params: { path: { run_id: runId } },
        body: { path, content: text },
      });
      if (error || !data) {
        setSaveError(
          (error as ProblemDetail | undefined) ?? {
            status: 0,
            title: 'save failed',
            type: 'about:blank',
          },
        );
        return;
      }
      setRead({ kind: 'ok', text, diff: false });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  if (path === null) {
    return (
      <div className="rp-file-view" data-testid="rp-file-view">
        <LeftHead address={null}>{paneControls}</LeftHead>
        <p className="rp-notice" role="status">
          {REFUSED_FILE_TEXT}
        </p>
      </div>
    );
  }

  const folder = detail.header.meta.folder;
  const text = read.kind === 'ok' ? read.text : null;
  const shownAsDiff = read.kind === 'ok' && read.diff;
  const modes: [Mode, string][] = [
    ['rendered', shownAsDiff ? 'Diff' : 'Rendered'],
    ['source', 'Source'],
  ];

  return (
    <div className="rp-file-view" data-testid="rp-file-view">
      <LeftHead address={fileAddress(runId, path, diff)}>
        <span className="rp-seg" role="group" aria-label="Show as">
          {modes.map(([key, word]) => (
            <button
              key={key}
              type="button"
              className="rp-btn rp-btn-sm"
              aria-pressed={mode === key}
              onClick={() => {
                setMode(key);
                setEditing(false);
              }}
            >
              {word}
            </button>
          ))}
        </span>
        <button
          type="button"
          className="rp-btn rp-btn-quiet rp-btn-sm"
          disabled={text === null}
          onClick={() => text !== null && download(path, text)}
        >
          download
        </button>
        {paneControls}
      </LeftHead>
      {read.kind === 'failed' ? (
        isFreedLog(detail, read.status, Date.now()) ? (
          <p className="rp-notice">{freedFileText(detail)}</p>
        ) : (
          <ReadFailed
            what="File"
            status={read.status}
            at={read.at}
            onReadAgain={() => void readFile()}
          />
        )
      ) : null}
      {text !== null ? (
        <div className="rp-file-reader">
          {editing ? (
            <FileEditor
              path={path}
              initialContent={text}
              branch={detail.run.branch}
              saving={saving}
              error={saveError}
              onSave={(next) => void save(next)}
              onCancel={() => {
                setEditing(false);
                setSaveError(null);
              }}
            />
          ) : shownAsDiff || mode === 'source' ? (
            <pre>{text}</pre>
          ) : (
            <FileViewer
              path={path}
              content={text}
              readOnlyLine={isListFile(folder, path) ? readOnlyLine(detail.run.plan_ref) : null}
              canEdit={canEditFile(detail.run, path, folder)}
              editing={false}
              onEditToggle={() => {
                setSaveError(null);
                setEditing(true);
              }}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
