/**
 * The file view in the run page's left pane (EXPERIENCE § 4.7, § 6.4; ARCHITECTURE.md § 3 T-3):
 * one file of the run read through `GET /runs/{id}/files?path=`, read on mount and on a path
 * change only (a file is not live), shown in F1's reader. A refused address is never read.
 * `diff=1` is asked only for a path the stopped run recorded as protected; the API answers 403
 * for any other.
 */
import { useEffect, useState, type ReactNode } from 'react';

import { initiativeFileAddress } from '../../lib/files/address';
import { canEditFile, isListFile, readOnlyLine } from '../../lib/run/artifacts';
import type { RunDetailOut } from '../../lib/run/detail';
import { fileAddress, freedFileText, offersDiff, REFUSED_FILE_TEXT } from '../../lib/run/file-path';
import type { LeftView } from '../../lib/run/left-address';
import { isFreedLog } from '../../lib/run/now';
import FileEditing from '../files/FileEditing';
import FileReader, { type ReaderMode } from '../files/FileReader';
import FileReaderHead, { download } from '../files/FileReaderHead';
import { useFileRead } from '../files/useFileRead';
import ReadFailed from './ReadFailed';
import { LeftHead } from './StepView';

interface Props {
  runId: string;
  detail: RunDetailOut;
  view: Extract<LeftView, { kind: 'file' } | { kind: 'refused' }>;
  paneControls: ReactNode;
}

export default function FileView({ runId, detail, view, paneControls }: Props) {
  const path = view.kind === 'file' ? view.path : null;
  // decided once: after the stop is resolved the API refuses the diff, and the diff already
  // read stays on screen
  const [diff] = useState(() => view.kind === 'file' && view.diff && offersDiff(detail, view.path));
  const { read, reload, setText } = useFileRead(path === null ? null : runId, path, diff);
  const [mode, setMode] = useState<ReaderMode>('rendered');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    setMode('rendered');
    setEditing(false);
  }, [runId, path, diff]);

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
  const listFile = isListFile(folder, path);
  const editable = text !== null && !shownAsDiff && canEditFile(detail.run, path, folder);
  const initiative = detail.initiative ?? null;

  return (
    <div className="rp-file-view" data-testid="rp-file-view">
      <LeftHead address={fileAddress(runId, path, diff)}>
        <FileReaderHead
          mode={mode}
          diff={shownAsDiff}
          onMode={(next) => {
            setMode(next);
            setEditing(false);
          }}
          onDownload={text !== null ? () => download(path, text) : undefined}
          onEdit={editable ? () => setEditing(true) : undefined}
          extra={
            initiative ? (
              <a className="fr-scope" href={initiativeFileAddress(initiative.id, path)}>
                Whole initiative ›
              </a>
            ) : null
          }
        />
        {paneControls}
      </LeftHead>
      {read.kind === 'failed' ? (
        isFreedLog(detail, read.status, Date.now()) ? (
          <p className="rp-notice">{freedFileText(detail)}</p>
        ) : (
          <ReadFailed what="File" status={read.status} at={read.at} onReadAgain={reload} />
        )
      ) : null}
      {text !== null ? (
        editing ? (
          <div className="fr-reader">
            <FileEditing
              runId={runId}
              path={path}
              text={text}
              branch={detail.run.branch}
              onSaved={(next) => {
                setText(next);
                setEditing(false);
              }}
              onClose={() => setEditing(false)}
            />
          </div>
        ) : (
          <FileReader
            path={path}
            folder={folder}
            text={text}
            diff={shownAsDiff}
            mode={mode}
            footer={
              listFile && !shownAsDiff ? (
                <p className="wf-artifacts-readonly" data-testid="artifacts-readonly">
                  {readOnlyLine(detail.run.plan_ref)}
                </p>
              ) : null
            }
          />
        )
      ) : null}
    </div>
  );
}
