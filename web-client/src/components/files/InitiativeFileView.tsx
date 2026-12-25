/**
 * The initiative-scope reader (EXPERIENCE § 6.4; ARCHITECTURE.md § 3 T-3, T-15, UI-3): the file
 * is read from its serving run. A refused address, an initiative with no files and a path no run
 * wrote are said in a sentence and read nothing.
 */
import { useEffect, useState } from 'react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { initiativeFileAddress, type InitiativeFileAddress } from '../../lib/files/address';
import {
  hasFiles,
  NO_FILES_TEXT,
  notAFileText,
  servingFailedText,
  servingRun,
  writtenByText,
  type ServedFile,
} from '../../lib/files/serving-run';
import { canEditFile, isListFile } from '../../lib/run/artifacts';
import type { RunDetailOut } from '../../lib/run/detail';
import { freedFileText, REFUSED_FILE_TEXT } from '../../lib/run/file-path';
import { isFreedLog } from '../../lib/run/now';
import { shortRunId } from '../../lib/run/run-header';
import ReadFailed from '../run-page/ReadFailed';
import FileEditing from './FileEditing';
import FileReader, { type ReaderMode } from './FileReader';
import FileReaderHead, { download } from './FileReaderHead';
import { useFileRead } from './useFileRead';

type InitiativeDetailOut = components['schemas']['InitiativeDetailOut'];

interface Props {
  detail: InitiativeDetailOut;
  file: InitiativeFileAddress;
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="fr-empty" role="status">
    {children}
  </p>
);

function Served({
  detail,
  path,
  served,
}: {
  detail: InitiativeDetailOut;
  path: string;
  served: ServedFile;
}) {
  const { runId } = served;
  const { read, reload, setText } = useFileRead(runId, path, false);
  const [run, setRun] = useState<RunDetailOut | null>(null);
  const [mode, setMode] = useState<ReaderMode>('rendered');
  const [editing, setEditing] = useState(false);
  // re-read when the polled initiative shows the run's status moved, so Edit follows the run
  const runStatus = detail.runs.find((r) => r.id === runId)?.status ?? null;

  useEffect(() => {
    let live = true;
    api
      .GET('/runs/{run_id}/detail', { params: { path: { run_id: runId } } })
      .then(({ data }) => live && data && setRun(data))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [runId, runStatus]);

  const text = read.kind === 'ok' ? read.text : null;
  const folder = run?.header.meta.folder ?? detail.folder;
  const editable =
    text !== null &&
    run !== null &&
    canEditFile(run.run, path, folder) &&
    !isListFile(folder, path);
  const runLink = <a href={`/runs/${runId}`}>{`run ${shortRunId(runId)}`}</a>;

  function failure(status: number | null, at: Date) {
    if (status === 403 || status === 404) {
      if (run && isFreedLog(run, status, Date.now())) return <Empty>{freedFileText(run)}</Empty>;
      return (
        <Empty>
          {servingFailedText(path, runId, status)} <a href={`/runs/${runId}`}>run {runId}</a>
        </Empty>
      );
    }
    return <ReadFailed what="File" status={status} at={at} onReadAgain={reload} />;
  }

  return (
    <div className="fr-view" data-testid="initiative-file-view">
      <FileReaderHead
        address={initiativeFileAddress(detail.id, path)}
        mode={mode}
        diff={false}
        onMode={(next) => {
          setMode(next);
          setEditing(false);
        }}
        onDownload={text !== null ? () => download(path, text) : undefined}
        onEdit={editable ? () => setEditing(true) : undefined}
      />
      {read.kind === 'failed' ? failure(read.status, read.at) : null}
      {text !== null && editing && run ? (
        <div className="fr-reader">
          <FileEditing
            runId={runId}
            path={path}
            text={text}
            branch={run.run.branch}
            onSaved={(next) => {
              setText(next);
              setEditing(false);
            }}
            onClose={() => setEditing(false)}
          />
        </div>
      ) : text !== null ? (
        <FileReader
          path={path}
          folder={detail.folder}
          text={text}
          diff={false}
          mode={mode}
          writtenBy={
            <>
              {`${writtenByText(served)} · `}
              {runLink}
            </>
          }
        />
      ) : null}
    </div>
  );
}

export default function InitiativeFileView({ detail, file }: Props) {
  if (file.kind === 'refused') return <Empty>{REFUSED_FILE_TEXT}</Empty>;
  if (!hasFiles(detail)) return <Empty>{NO_FILES_TEXT}</Empty>;
  if (file.kind === 'list') return <Empty>Open a file from the tree.</Empty>;
  const served = servingRun(detail, file.path);
  if (served === null) {
    return (
      <Empty>
        {notAFileText(file.path)}{' '}
        <a href={initiativeFileAddress(detail.id)}>the files of this initiative</a>
      </Empty>
    );
  }
  return (
    <Served key={`${served.runId} ${file.path}`} detail={detail} path={file.path} served={served} />
  );
}
