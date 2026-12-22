// @vitest-environment jsdom
/**
 * The Instances page (story 2.6, SPEC CAP-3): the island drives the real store and
 * `garden-api.ts` against a stubbed `fetch` that answers Garden's own routes.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import InstancesPage from '../../src/islands/InstancesPage';
import type { RegistryItem } from '../../src/lib/garden-api';
import type { OverviewOut, ReadResult } from '../../src/lib/read-result';
import { refreshRegistry, resetInstances, startInstances } from '../../src/stores/instances';

vi.mock('../../src/stores/instances', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/stores/instances')>();
  return { ...actual, startInstances: vi.fn(actual.startInstances) };
});

const TOKEN = 'unit-placeholder-instance-token-7f3a';

type Answer = [status: number, body: unknown];
type Call = { method: string; path: string; body: Record<string, unknown> | null };

function overview(name: string | null): OverviewOut {
  return {
    instance: { name },
    initiatives: [],
    projects: [],
    runs: [],
    overview_contract: 1,
    read_at: '2026-12-22T10:00:00Z',
  } as OverviewOut;
}

function connected(
  id: string,
  version = '1.0.0-beta.14',
  served: string | null = null,
): ReadResult {
  return {
    instance_id: id,
    outcome: 'connected',
    version,
    overview: overview(served),
    checked_at: '2026-12-22T10:00:00Z',
    failure: null,
  };
}

function item(id: string, name: string, port = 8040): RegistryItem {
  return {
    id,
    name,
    api_url: `http://127.0.0.1:${port}`,
    web_url: `http://127.0.0.1:${port + 300}`,
    has_token: true,
  };
}

/** Garden's routes over an in-memory registry; every call and every answer body is recorded. */
class Garden {
  items: RegistryItem[];
  reads = new Map<string, ReadResult>();
  calls: Call[] = [];
  answered: string[] = [];
  next: Partial<Record<'POST' | 'PUT' | 'DELETE', Answer>> = {};
  listGate: Promise<void> | null = null;
  private seq = 0;

  constructor(items: RegistryItem[] = []) {
    this.items = items.map((entry) => ({ ...entry }));
  }

  fetch = vi.fn(async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body =
      typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    this.calls.push({ method, path: input, body });
    if (method === 'GET' && input === '/api/instances' && this.listGate) await this.listGate;
    const [status, answer] = this.route(method, input, body);
    const text = answer === null ? null : JSON.stringify(answer);
    if (text !== null) this.answered.push(text);
    return new Response(text, { status });
  });

  writes(): Call[] {
    return this.calls.filter((call) => call.method !== 'GET');
  }

  private route(method: string, path: string, body: Record<string, unknown> | null): Answer {
    const readMatch = /^\/api\/instances\/([^/]+)\/read$/.exec(path);
    if (method === 'GET' && readMatch) {
      const id = decodeURIComponent(readMatch[1]!);
      return [200, this.reads.get(id) ?? connected(id)];
    }
    if (method === 'GET' && path === '/api/instances') return [200, this.items];
    const override = this.next[method as 'POST' | 'PUT' | 'DELETE'];
    if (override) {
      delete this.next[method as 'POST' | 'PUT' | 'DELETE'];
      return override;
    }
    const id = decodeURIComponent(path.replace('/api/instances/', ''));
    const fields = {
      name: String(body?.name),
      api_url: String(body?.api_url),
      web_url: String(body?.web_url),
    };
    if (method === 'POST') {
      const saved = { id: `new-${(this.seq += 1)}`, ...fields, has_token: true };
      this.items.push(saved);
      return [201, { instance: saved, read: this.reads.get(saved.id) ?? connected(saved.id) }];
    }
    if (method === 'PUT') {
      const at = this.items.findIndex((entry) => entry.id === id);
      this.items[at] = { ...this.items[at]!, ...fields };
      return [200, { instance: this.items[at], read: connected(id) }];
    }
    this.items = this.items.filter((entry) => entry.id !== id);
    return [204, null];
  }
}

let garden: Garden;

function serve(items: RegistryItem[] = []): Garden {
  garden = new Garden(items);
  vi.stubGlobal('fetch', garden.fetch);
  return garden;
}

function field(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function type(label: string, value: string): void {
  fireEvent.change(field(label), { target: { value } });
}

function fieldMessage(label: string): string {
  const input = field(label);
  const id = input.getAttribute('aria-describedby') ?? '';
  return id
    .split(' ')
    .map((part) => document.getElementById(part)?.textContent ?? '')
    .join(' ');
}

function row(name: string): HTMLElement {
  const cell = screen.getByText(name, { selector: 'td b, td strong' });
  return cell.closest('tr') as HTMLElement;
}

async function openAdd(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Add an instance' }));
}

function fillAdd(name = 'client-east'): void {
  type('Name shown in Garden', name);
  type('API address', 'http://127.0.0.1:8050');
  type('Web address', 'http://127.0.0.1:4360');
  type('Read-only token', TOKEN);
}

async function openEdit(name: string): Promise<void> {
  const target = await waitFor(() => row(name));
  fireEvent.click(within(target).getByRole('button', { name: 'Edit' }));
  await screen.findByRole('button', { name: 'Save' });
}

function noTokenAnywhere(): void {
  expect(document.body.textContent).not.toContain(TOKEN);
  for (const input of Array.from(document.querySelectorAll('input'))) {
    expect(input.value).not.toContain(TOKEN);
  }
  for (const text of garden.answered) expect(text).not.toContain(TOKEN);
}

beforeEach(() => {
  vi.mocked(startInstances).mockClear();
});

afterEach(() => {
  cleanup();
  resetInstances();
  vi.unstubAllGlobals();
});

describe('instances page', () => {
  it('adds_a_connected_instance', async () => {
    serve();
    render(<InstancesPage pollSeconds={30} />);
    await openAdd();
    fillAdd();
    fireEvent.click(screen.getByRole('button', { name: 'Add and read' }));

    await waitFor(() =>
      expect(within(row('client-east')).getByText('connected · 1.0.0-beta.14')).toBeTruthy(),
    );
    const posts = garden.writes();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ method: 'POST', path: '/api/instances' });
    expect(posts[0]!.body).toEqual({
      name: 'client-east',
      api_url: 'http://127.0.0.1:8050',
      web_url: 'http://127.0.0.1:4360',
      token: TOKEN,
    });
    expect(screen.queryByRole('button', { name: 'Add and read' })).toBeNull();
  });

  it('refuses_a_writing_token', async () => {
    serve();
    garden.next.POST = [
      422,
      { field: 'token', message: 'This token can change the instance. Use its read-only token.' },
    ];
    render(<InstancesPage pollSeconds={30} />);
    await openAdd();
    fillAdd();
    fireEvent.click(screen.getByRole('button', { name: 'Add and read' }));

    await waitFor(() =>
      expect(fieldMessage('Read-only token')).toContain(
        'This token can change the instance. Use its read-only token.',
      ),
    );
    expect(field('Read-only token').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toContain('Use its read-only token.');
    expect(field('Name shown in Garden').value).toBe('client-east');
    expect(field('API address').value).toBe('http://127.0.0.1:8050');
    expect(field('Web address').value).toBe('http://127.0.0.1:4360');
    expect(screen.getByRole('button', { name: 'Add and read' })).toBeTruthy();
    expect(screen.queryByText('client-east', { selector: 'td b, td strong' })).toBeNull();
    expect(garden.writes()).toHaveLength(1);
  });

  it.each([
    ['API address', 'api_url', 'No answer from this address.'],
    ['Read-only token', 'token', 'The instance refused this token.'],
    [
      'API address',
      'api_url',
      'This instance runs 1.0.0-beta.9, too old for Garden. Upgrade it to connect.',
    ],
    ['Read-only token', 'token', 'Garden could not confirm this token is read-only.'],
  ])('saves_nothing_on_failure: %s shows "%s"', async (label, name, message) => {
    serve();
    garden.next.POST = [422, { field: name, message }];
    render(<InstancesPage pollSeconds={30} />);
    await openAdd();
    fillAdd();
    fireEvent.click(screen.getByRole('button', { name: 'Add and read' }));

    await waitFor(() => expect(fieldMessage(label)).toContain(message));
    expect(field(label).getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByText('client-east', { selector: 'td b, td strong' })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(garden.items).toEqual([]);
  });

  it('edit_keeps_the_saved_token', async () => {
    serve([item('id-1', 'client-south')]);
    render(<InstancesPage pollSeconds={30} />);
    await openEdit('client-south');
    expect(field('Read-only token').value).toBe('');
    expect(field('Read-only token').placeholder).toBe('saved — paste a new one to replace it');
    expect(field('API address').value).toBe('http://127.0.0.1:8040');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());
    const puts = garden.writes();
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ method: 'PUT', path: '/api/instances/id-1' });
    expect(puts[0]!.body).not.toHaveProperty('token');
  });

  it('address_change_asks_for_the_token', async () => {
    serve([item('id-1', 'client-south')]);
    render(<InstancesPage pollSeconds={30} />);
    await openEdit('client-south');

    type('API address', 'http://127.0.0.1:9000');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fieldMessage('Read-only token')).toContain(
      'Paste the read-only token again: the API address changed.',
    );
    expect(field('Read-only token').getAttribute('aria-invalid')).toBe('true');
    expect(garden.writes()).toHaveLength(0);

    type('API address', 'http://127.0.0.1:8040/');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(garden.writes()).toHaveLength(1));
    expect(garden.writes()[0]!.body).not.toHaveProperty('token');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());

    await openEdit('client-south');
    type('API address', 'http://127.0.0.1:9000');
    type('Read-only token', TOKEN);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(garden.writes()).toHaveLength(2));
    expect(garden.writes()[1]!.body).toMatchObject({
      api_url: 'http://127.0.0.1:9000',
      token: TOKEN,
    });
  });

  it('edit_saves_name_and_address', async () => {
    serve([item('id-1', 'client-south')]);
    render(<InstancesPage pollSeconds={0.05} />);
    await openEdit('client-south');
    type('Name shown in Garden', 'client-south-2');
    type('Web address', 'http://127.0.0.1:5000');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const updated = await waitFor(() => row('client-south-2'));
    expect(within(updated).getByText('http://127.0.0.1:5000')).toBeTruthy();
    expect(screen.queryByText('client-south', { selector: 'td b, td strong' })).toBeNull();
    const afterSave = garden.calls.length;
    await waitFor(() =>
      expect(garden.calls.slice(afterSave).some((call) => call.path.endsWith('/read'))).toBe(true),
    );
    const reads = garden.calls.slice(afterSave).filter((call) => call.path.endsWith('/read'));
    for (const read of reads) expect(read.path).toBe('/api/instances/id-1/read');
  });

  it('never_shows_a_token', async () => {
    serve([item('id-1', 'client-south')]);
    render(<InstancesPage pollSeconds={30} />);
    const listed = await waitFor(() => row('client-south'));
    expect(within(listed).getByText('saved')).toBeTruthy();
    noTokenAnywhere();

    garden.next.POST = [422, { field: 'token', message: 'The instance refused this token.' }];
    await openAdd();
    fillAdd();
    fireEvent.click(screen.getByRole('button', { name: 'Add and read' }));
    await waitFor(() => expect(fieldMessage('Read-only token')).toContain('refused this token'));
    noTokenAnywhere();

    type('Read-only token', TOKEN);
    fireEvent.click(screen.getByRole('button', { name: 'Add and read' }));
    await waitFor(() => expect(row('client-east')).toBeTruthy());
    noTokenAnywhere();

    await openEdit('client-south');
    type('Read-only token', TOKEN);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());
    noTokenAnywhere();
    for (const entry of Array.from(document.querySelectorAll('tbody tr'))) {
      expect(entry.textContent).toContain('saved');
    }

    await openEdit('client-south');
    expect(field('Read-only token').value).toBe('');
    noTokenAnywhere();
  });

  it('removes_after_naming', async () => {
    serve([item('id-1', 'client-north', 8040), item('id-2', 'client-south', 8041)]);
    render(<InstancesPage pollSeconds={30} />);
    const target = await waitFor(() => row('client-south'));
    fireEvent.click(within(target).getByRole('button', { name: 'Remove…' }));

    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent ===
            'Remove client-south from Garden? Its gardens and health line leave the screen and its token is deleted from Garden. The instance itself is not changed.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('button', { name: 'Remove client-south' })).toBeNull();
    expect(garden.writes()).toHaveLength(0);

    fireEvent.click(within(row('client-south')).getByRole('button', { name: 'Remove…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove client-south' }));
    await waitFor(() =>
      expect(screen.queryByText('client-south', { selector: 'td b, td strong' })).toBeNull(),
    );
    expect(garden.writes()).toEqual([
      { method: 'DELETE', path: '/api/instances/id-2', body: null },
    ]);
    expect(row('client-north')).toBeTruthy();
  });

  it('shows_the_served_name', async () => {
    serve([item('id-1', 'client-south', 8040), item('id-2', 'client-north', 8041)]);
    garden.reads.set('id-1', connected('id-1', '1.0.0-beta.14', 'south-prod'));
    garden.reads.set('id-2', connected('id-2', '1.0.0-beta.14', 'client-north'));
    render(<InstancesPage pollSeconds={30} />);

    await waitFor(() =>
      expect(within(row('client-south')).getByText('serves “south-prod”')).toBeTruthy(),
    );
    await waitFor(() =>
      expect(within(row('client-north')).getByText('connected · 1.0.0-beta.14')).toBeTruthy(),
    );
    expect(within(row('client-north')).queryByText(/serves/)).toBeNull();
    expect(row('client-north').textContent?.match(/client-north/g)).toHaveLength(1);
  });

  it('empty_registry', async () => {
    serve();
    let open!: () => void;
    garden.listGate = new Promise<void>((resolve) => (open = resolve));
    render(<InstancesPage pollSeconds={30} />);
    await waitFor(() => expect(garden.calls).toHaveLength(1));
    expect(screen.queryByText('No instance registered')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add an instance' })).toBeNull();
    expect(screen.queryByText(/Register an instance with its addresses/)).toBeNull();

    await act(async () => open());
    expect(await screen.findByText('No instance registered')).toBeTruthy();
    expect(
      screen.getByText(
        'Garden draws one garden per project from the orchestrator instances it can read. Register an instance with its addresses and a read-only token to see its gardens.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add an instance' }));
    expect(field('Name shown in Garden')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add and read' })).toBeTruthy();
  });

  it('passes_the_poll_interval', async () => {
    serve();
    render(<InstancesPage pollSeconds={12} />);
    expect(startInstances).toHaveBeenCalledWith(12);
    await screen.findByText('No instance registered');
  });

  it('lead_shows_the_interval', async () => {
    serve();
    render(<InstancesPage pollSeconds={12} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Instances' })).toBeTruthy();
    expect(
      screen.getByText(
        'The orchestrator instances Garden reads, each with its own read-only token. Garden reads each one every 12 s and changes nothing on it.',
      ),
    ).toBeTruthy();
    await screen.findByText('No instance registered');
  });
});

describe('instances page, after a write (story 2.6 review)', () => {
  it('keeps_the_form_until_the_row_is_in', async () => {
    serve();
    render(<InstancesPage pollSeconds={30} />);
    await openAdd();
    fillAdd();
    let release: () => void = () => undefined;
    garden.listGate = new Promise((resolve) => (release = resolve));
    fireEvent.click(screen.getByRole('button', { name: 'Add and read' }));

    await waitFor(() => expect(garden.writes()).toHaveLength(1));
    expect(screen.queryByText('No instance registered')).toBeNull();
    expect(
      (screen.getByRole('button', { name: 'Add and read' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    garden.listGate = null;
    release();
    await waitFor(() => expect(row('client-east')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Add and read' })).toBeNull();
    expect(screen.queryByText('No instance registered')).toBeNull();
  });

  it('closes_the_edit_form_when_its_instance_leaves', async () => {
    serve([item('id-1', 'client-north', 8040), item('id-2', 'client-south', 8041)]);
    render(<InstancesPage pollSeconds={30} />);
    await openEdit('client-south');
    type('Read-only token', TOKEN);

    garden.items = garden.items.filter((entry) => entry.id !== 'id-2');
    await act(async () => {
      await refreshRegistry();
    });

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());
    expect(row('client-north')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add an instance' }));
    expect(field('Read-only token').value).toBe('');
    noTokenAnywhere();
  });
});
