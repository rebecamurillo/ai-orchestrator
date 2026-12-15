/**
 * The workspace's files mode (EXPERIENCE § 6.1): the map column becomes the initiative's files
 * tree with "‹ Map" back, the main column the reader of the file the address names.
 */
import type { components } from '../../api/schema';
import type { InitiativeFileAddress } from '../../lib/files/address';
import FilesTree from '../files/FilesTree';
import InitiativeFileView from '../files/InitiativeFileView';

type InitiativeDetailOut = components['schemas']['InitiativeDetailOut'];

interface Props {
  detail: InitiativeDetailOut;
  file: InitiativeFileAddress;
}

export default function WorkspaceFiles({ detail, file }: Props) {
  return (
    <div className="ws-body">
      <aside className="ws-map ws-files" aria-label="Files of the initiative">
        <p className="ws-files-head">
          <a href={`/initiatives/${detail.id}`}>‹ Map</a>
          <span>Files of the initiative</span>
        </p>
        <FilesTree scope={{ kind: 'initiative', initiativeId: detail.id }} />
      </aside>
      <div className="ws-maincol">
        <InitiativeFileView detail={detail} file={file} />
      </div>
    </div>
  );
}
