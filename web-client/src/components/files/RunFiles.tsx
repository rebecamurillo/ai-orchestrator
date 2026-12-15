/**
 * The run panel's Files tab (EXPERIENCE § 6.2, § 6.5; ARCHITECTURE.md UI-9): F1 at run scope,
 * filtered by the diagram's *Files* focus, a file opening in the left pane; a run in no
 * initiative says why its files cannot be listed.
 */
import { useStore } from '@nanostores/react';

import type { RunDetailOut } from '../../lib/run/detail';
import { $filesFocus } from '../../stores/files-focus';
import { openFile } from '../../stores/left-view';
import FilesSolo from './FilesSolo';
import FilesTree from './FilesTree';

interface Props {
  runId: string;
  detail: RunDetailOut;
}

export default function RunFiles({ runId, detail }: Props) {
  const focus = useStore($filesFocus);
  if (!detail.initiative) return <FilesSolo detail={detail} />;
  return (
    <FilesTree
      scope={{ kind: 'run', runId }}
      initiativeId={detail.initiative.id}
      focus={focus}
      onClearFocus={() => $filesFocus.set(null)}
      onOpen={(path) => openFile(path, false)}
    />
  );
}
