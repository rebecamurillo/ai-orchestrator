/**
 * The registry page (SPEC CAP-3): Garden's own routes decide what is saved; this island only
 * sends the form and shows the answer. An instance token lives in the form's state alone and is
 * cleared after every write, whatever its outcome (AC-3).
 */
import { useStore } from '@nanostores/react';
import { type SyntheticEvent, type ReactNode, useEffect, useState } from 'react';

import {
  createInstance,
  type InstanceFields,
  removeInstance,
  updateInstance,
  type WriteCall,
} from '../lib/garden-api';
import type { InstanceState } from '../lib/instance-state';
import { normalizeUrl } from '../lib/url';
import {
  $instances,
  $registryRead,
  type InstanceView,
  refreshRegistry,
  startInstances,
} from '../stores/instances';

type FieldKey = keyof InstanceFields;

type FormMode = { mode: 'add' } | { mode: 'edit'; id: string; name: string; savedApi: string };

const EMPTY: InstanceFields = { name: '', api_url: '', web_url: '', token: '' };

const FIELD_KEYS: FieldKey[] = ['name', 'api_url', 'web_url', 'token'];

const ADDRESS_CHANGED = 'Paste the read-only token again: the API address changed.';

const STATE_WORD: Record<InstanceState, string> = {
  connected: 'connected',
  down: 'not answering',
  token_refused: 'token refused',
  too_old: 'version too old',
  reading: 'reading',
};

const STATE_CLASS: Record<InstanceState, string> = {
  connected: 'st-neutral',
  down: 'st-failed',
  token_refused: 'st-failed',
  too_old: 'st-idle',
  reading: 'st-idle',
};

const MARK_PATHS = {
  connected: <circle cx="5" cy="5" r="4" fill="currentColor" />,
  failed: (
    <path
      d="M1.5 1.5 L8.5 8.5 M8.5 1.5 L1.5 8.5"
      stroke="currentColor"
      strokeWidth="2.4"
      fill="none"
    />
  ),
  old: <polygon points="5,1.2 9,8.8 1,8.8" fill="none" stroke="currentColor" strokeWidth="1.4" />,
  reading: (
    <circle
      cx="5"
      cy="5"
      r="3.8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeDasharray="2 1.6"
    />
  ),
};

const MARK_OF: Record<InstanceState, keyof typeof MARK_PATHS> = {
  connected: 'connected',
  down: 'failed',
  token_refused: 'failed',
  too_old: 'old',
  reading: 'reading',
};

function Mark({ shape }: { shape: keyof typeof MARK_PATHS }) {
  return (
    <svg className="mark" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      {MARK_PATHS[shape]}
    </svg>
  );
}

function norm(address: string): string {
  const url = normalizeUrl(address);
  return url.ok ? url.url : address.trim();
}

function failureLine(call: WriteCall<unknown>, verb: string): string {
  if (call.kind === 'failed' && call.failure.kind === 'status') {
    return `Nothing was ${verb}: Garden answered ${call.failure.status}.`;
  }
  return `Nothing was ${verb}: Garden did not answer.`;
}

function Field({
  id,
  label,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  help: string;
  error: string | undefined;
  children: (props: {
    id: string;
    'aria-describedby': string;
    'aria-invalid'?: 'true';
  }) => ReactNode;
}) {
  const described = error ? `${id}-error` : `${id}-help`;
  return (
    <div className={error ? 'field error' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {children({
        id,
        'aria-describedby': described,
        ...(error ? { 'aria-invalid': 'true' as const } : {}),
      })}
      {error ? (
        <p id={`${id}-error`} className="message" role="alert">
          <Mark shape="failed" />
          {error}
        </p>
      ) : (
        <p id={`${id}-help`} className="help">
          {help}
        </p>
      )}
    </div>
  );
}

function InstanceForm({
  form,
  values,
  errors,
  formError,
  pending,
  onChange,
  onSubmit,
  onCancel,
}: {
  form: FormMode;
  values: InstanceFields;
  errors: Partial<Record<FieldKey, string>>;
  formError: string | null;
  pending: boolean;
  onChange: (key: FieldKey, value: string) => void;
  onSubmit: (event: SyntheticEvent) => void;
  onCancel: () => void;
}) {
  const editing = form.mode === 'edit';
  const addressChanged = editing && norm(values.api_url) !== norm(form.savedApi);
  const input = (key: FieldKey, placeholder: string) =>
    function render(props: { id: string; 'aria-describedby': string; 'aria-invalid'?: 'true' }) {
      return (
        <input
          {...props}
          value={values[key]}
          placeholder={placeholder}
          onChange={(event) => onChange(key, event.target.value)}
        />
      );
    };
  return (
    <form className="instance-form" onSubmit={onSubmit} noValidate>
      <h2>{editing ? `Edit ${form.name}` : 'Add an instance'}</h2>
      <Field
        id="instance-name"
        label="Name shown in Garden"
        help="Your name for it. If the instance serves another name, Garden shows that one beside it."
        error={errors.name}
      >
        {input('name', 'client-east')}
      </Field>
      <Field
        id="instance-api-url"
        label="API address"
        help="Where Garden reads the instance."
        error={errors.api_url}
      >
        {input('api_url', 'http://127.0.0.1:8040')}
      </Field>
      <Field
        id="instance-web-url"
        label="Web address"
        help="Where “Open in orchestrator” sends you."
        error={errors.web_url}
      >
        {input('web_url', 'http://127.0.0.1:4351')}
      </Field>
      <Field
        id="instance-token"
        label="Read-only token"
        help={addressChanged ? ADDRESS_CHANGED : 'Stored encrypted and never shown again.'}
        error={errors.token}
      >
        {(props) => (
          <input
            {...props}
            type="password"
            autoComplete="off"
            value={values.token}
            placeholder={
              editing
                ? 'saved — paste a new one to replace it'
                : 'paste the instance’s read-only token'
            }
            onChange={(event) => onChange('token', event.target.value)}
          />
        )}
      </Field>
      {formError && (
        <p className="message form-message" role="alert">
          <Mark shape="failed" />
          {formError}
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="primary" disabled={pending}>
          {editing ? 'Save' : 'Add and read'}
        </button>
        <button type="button" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
        <span className="note">
          Garden reads the instance once before saving: version, name, token.
        </span>
      </div>
    </form>
  );
}

function InstanceRow({
  view,
  onEdit,
  onRemove,
  disabled,
}: {
  view: InstanceView;
  onEdit: () => void;
  onRemove: () => void;
  disabled: boolean;
}) {
  const { registry, served_name, state, version } = view;
  return (
    <tr>
      <td>
        <b>{registry.name}</b>
        {served_name !== null && served_name !== registry.name && (
          <div className="sub">serves “{served_name}”</div>
        )}
      </td>
      <td className="mono">
        <div>{registry.api_url}</div>
        <div className="sub">{registry.web_url}</div>
      </td>
      <td className="mono">{version ?? '—'}</td>
      <td className={STATE_CLASS[state]}>
        <span className="state">
          <Mark shape={MARK_OF[state]} />
          <span>
            {STATE_WORD[state]}
            {version !== null && ` · ${version}`}
          </span>
        </span>
      </td>
      <td className="sub">saved</td>
      <td className="actions">
        <button type="button" onClick={onEdit} disabled={disabled}>
          Edit
        </button>
        <button type="button" onClick={onRemove} disabled={disabled}>
          Remove…
        </button>
      </td>
    </tr>
  );
}

export default function InstancesPage({ pollSeconds }: { pollSeconds: number }) {
  useEffect(() => startInstances(pollSeconds), [pollSeconds]);
  const instances = useStore($instances);
  const registryRead = useStore($registryRead);

  const [form, setForm] = useState<FormMode | null>(null);
  const [values, setValues] = useState<InstanceFields>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  // the edit form renders inside its row: once the row leaves the registry, a pasted token
  // would stay in state with no form on screen
  const editedId = form?.mode === 'edit' ? form.id : null;
  const editedGone =
    editedId !== null && registryRead && !instances.some((view) => view.registry.id === editedId);
  useEffect(() => {
    if (editedGone) closeForm();
  }, [editedGone]);

  function openForm(next: FormMode, filled: InstanceFields): void {
    setForm(next);
    setValues(filled);
    setErrors({});
    setFormError(null);
    setRemoving(null);
  }

  function closeForm(): void {
    setForm(null);
    setValues(EMPTY);
    setErrors({});
    setFormError(null);
  }

  function openAdd(): void {
    openForm({ mode: 'add' }, EMPTY);
  }

  function openEdit({ registry }: InstanceView): void {
    openForm(
      { mode: 'edit', id: registry.id, name: registry.name, savedApi: registry.api_url },
      { name: registry.name, api_url: registry.api_url, web_url: registry.web_url, token: '' },
    );
  }

  function change(key: FieldKey, value: string): void {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: SyntheticEvent): Promise<void> {
    event.preventDefault();
    if (form === null || pending) return;
    const fields = values;
    if (
      form.mode === 'edit' &&
      norm(fields.api_url) !== norm(form.savedApi) &&
      fields.token.trim() === ''
    ) {
      setErrors({ token: ADDRESS_CHANGED });
      setFormError(null);
      return;
    }
    setPending(true);
    const call =
      form.mode === 'add' ? await createInstance(fields) : await updateInstance(form.id, fields);
    if (call.kind === 'session_ended') {
      window.location.assign('/login');
      return;
    }
    if (call.kind === 'ok') {
      // the form closes once the row is in: closed earlier, an empty registry shows "No
      // instance registered" for the saved instance and invites a duplicate Add
      await refreshRegistry();
      setPending(false);
      closeForm();
      return;
    }
    setPending(false);
    setValues((current) => ({ ...current, token: '' }));
    if (call.kind === 'refused' && (FIELD_KEYS as string[]).includes(call.field)) {
      setErrors({ [call.field]: call.message });
      setFormError(null);
    } else {
      setErrors({});
      setFormError(call.kind === 'refused' ? call.message : failureLine(call, 'saved'));
    }
  }

  async function confirmRemove(id: string): Promise<void> {
    setPending(true);
    const call = await removeInstance(id);
    if (call.kind === 'session_ended') {
      window.location.assign('/login');
      return;
    }
    const gone =
      call.kind === 'ok' ||
      (call.kind === 'failed' && call.failure.kind === 'status' && call.failure.status === 404);
    if (gone) {
      await refreshRegistry();
      setPending(false);
      setRemoving(null);
      setRemoveError(null);
      return;
    }
    setPending(false);
    setRemoveError(call.kind === 'refused' ? call.message : failureLine(call, 'removed'));
  }

  const formProps = {
    values,
    errors,
    formError,
    pending,
    onChange: change,
    onSubmit: (event: SyntheticEvent) => void submit(event),
    onCancel: closeForm,
  };

  return (
    <div className="page">
      <h1>Instances</h1>
      <p className="lead">
        The orchestrator instances Garden reads, each with its own read-only token. Garden reads
        each one every {pollSeconds} s and changes nothing on it.
      </p>
      {registryRead && instances.length === 0 && form?.mode !== 'add' && (
        <div className="empty">
          <h2>No instance registered</h2>
          <p>
            Garden draws one garden per project from the orchestrator instances it can read.
            Register an instance with its addresses and a read-only token to see its gardens.
          </p>
          <button type="button" className="primary" onClick={openAdd}>
            Add an instance
          </button>
        </div>
      )}
      {instances.length > 0 && (
        <table className="registry">
          <thead>
            <tr>
              <th>Name</th>
              <th>API · web address</th>
              <th>Version</th>
              <th>State</th>
              <th>Read-only token</th>
              <th>
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {instances.flatMap((view) => {
              const id = view.registry.id;
              const rows = [
                <InstanceRow
                  key={id}
                  view={view}
                  disabled={pending}
                  onEdit={() => openEdit(view)}
                  onRemove={() => {
                    setRemoving(id);
                    setRemoveError(null);
                  }}
                />,
              ];
              if (removing === id) {
                rows.push(
                  <tr key={`${id}-remove`}>
                    <td colSpan={6}>
                      <div className="confirm">
                        <Mark shape="failed" />
                        <p>
                          Remove {view.registry.name} from Garden? Its gardens and health line leave
                          the screen and its token is deleted from Garden. The instance itself is
                          not changed.
                        </p>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => {
                            setRemoving(null);
                            setRemoveError(null);
                          }}
                        >
                          Keep
                        </button>
                        <button
                          type="button"
                          className="danger"
                          disabled={pending}
                          onClick={() => void confirmRemove(id)}
                        >
                          Remove {view.registry.name}
                        </button>
                      </div>
                      {removeError && (
                        <p className="message" role="alert">
                          <Mark shape="failed" />
                          {removeError}
                        </p>
                      )}
                    </td>
                  </tr>,
                );
              }
              if (form?.mode === 'edit' && form.id === id) {
                rows.push(
                  <tr key={`${id}-edit`}>
                    <td colSpan={6}>
                      <InstanceForm form={form} {...formProps} />
                    </td>
                  </tr>,
                );
              }
              return rows;
            })}
          </tbody>
        </table>
      )}
      {form?.mode === 'add' && <InstanceForm form={form} {...formProps} />}
      {registryRead && instances.length > 0 && form?.mode !== 'add' && (
        <p className="add">
          <button type="button" className="primary" onClick={openAdd}>
            Add an instance
          </button>
        </p>
      )}
    </div>
  );
}
