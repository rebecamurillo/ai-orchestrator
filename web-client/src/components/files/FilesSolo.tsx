/**
 * The Files tab of a run in no initiative (EXPERIENCE § 6.5): no list can be read, so the tab
 * says why, with the search disabled. Reads nothing.
 */
import { useEffect, useRef } from 'react';

import '../../styles/files.css';
import type { RunDetailOut } from '../../lib/run/detail';
import { SOLO_HEAD, soloBody, soloOpenNow } from '../../lib/files/solo';
import { pullRequest } from '../../lib/run/state-block';
import { $filesSearchPending, takePendingSearch } from '../../stores/files-search';
import FilesSearch from './FilesSearch';

export default function FilesSolo({ detail }: { detail: RunDetailOut }) {
  const searchRef = useRef<HTMLInputElement>(null);
  const pr = pullRequest(detail);
  // a `/` pressed while this tab is shown has no field to focus; left pending, a later F1 mount
  // in the same page (the workspace's next run) would take focus for it
  useEffect(
    () =>
      $filesSearchPending.subscribe((pending) => {
        if (pending) takePendingSearch();
      }),
    [],
  );
  return (
    <div className="ft">
      <FilesSearch
        scope={{ kind: 'run', runId: detail.run.id }}
        value=""
        onChange={() => undefined}
        inputRef={searchRef}
        disabled
      />
      <p className="ft-solo" data-testid="files-solo" role="status">
        <strong>{SOLO_HEAD}</strong> {soloBody(detail.header.meta.repository)}{' '}
        {soloOpenNow(pr !== null)}
        {pr !== null ? (
          <>
            <a href={pr.url}>pull request #{pr.number}</a>.
          </>
        ) : null}
      </p>
    </div>
  );
}
