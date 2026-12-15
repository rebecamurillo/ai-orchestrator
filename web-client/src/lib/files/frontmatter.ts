/**
 * A file's YAML frontmatter read as flat properties for the reader's one properties line
 * (EXPERIENCE § 6.4). Only top-level `key: value` scalars count; lists, blocks and nested
 * lines are skipped. No YAML parser: the values are shown, never interpreted. Pure.
 */
import { stateOfString, type Shown } from '../state-map';

export interface Frontmatter {
  fields: Record<string, string>;
  body: string;
}

export interface PropertyItem {
  label: string | null;
  value: string;
  shown?: Shown;
}

const FIELD = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/;

function unquoted(value: string): string {
  const v = value.trim();
  const quoted = v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0];
  return quoted ? v.slice(1, -1) : v;
}

export function splitFrontmatter(text: string): Frontmatter {
  const lines = text.split('\n');
  const close = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (close === -1) return { fields: {}, body: text };
  const fields: Record<string, string> = {};
  for (const line of lines.slice(1, close)) {
    const match = FIELD.exec(line);
    if (!match) continue;
    const value = unquoted(match[2]!);
    if (value !== '') fields[match[1]!] = value;
  }
  return { fields, body: lines.slice(close + 1).join('\n') };
}

export function propertyItems(fields: Record<string, string>): PropertyItem[] {
  const items: PropertyItem[] = [];
  const { status, size, review_tier: tier, date } = fields;
  const baseline = fields.baseline_revision ?? fields.baseline;
  if (status !== undefined)
    items.push({ label: null, value: status, shown: stateOfString(status) });
  if (size !== undefined) items.push({ label: 'size', value: size });
  if (tier !== undefined) items.push({ label: 'review tier', value: tier });
  if (date !== undefined) items.push({ label: null, value: date });
  if (baseline !== undefined) items.push({ label: 'baseline', value: baseline.slice(0, 7) });
  return items;
}
