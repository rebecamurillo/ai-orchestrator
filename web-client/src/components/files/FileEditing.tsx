/**
 * Edit while the run waits on you (BR-5): the editor in the reader's footer slot, saved through
 * `PUT /runs/{id}/files`; a refused save shows the API's text and keeps the editor.
 */
import { useState } from 'react';

import type { components } from '../../api/schema';
import FileEditor from '../run/FileEditor';
import { saveFile } from './useFileRead';

type ProblemDetail = components['schemas']['ProblemDetail'];

interface Props {
  runId: string;
  path: string;
  text: string;
  branch: string;
  onSaved: (text: string) => void;
  onClose: () => void;
}

export default function FileEditing({ runId, path, text, branch, onSaved, onClose }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ProblemDetail | null>(null);

  async function save(next: string): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const refused = await saveFile(runId, path, next);
      if (refused) setError(refused);
      else onSaved(next);
    } finally {
      setSaving(false);
    }
  }

  return (
    <FileEditor
      path={path}
      initialContent={text}
      branch={branch}
      saving={saving}
      error={error}
      onSave={(next) => void save(next)}
      onCancel={onClose}
    />
  );
}
