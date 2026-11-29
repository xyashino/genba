import { readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseOrderMarkdown, resolveOrderDag } from '../order.ts';

const TEMPLATES_DIR = resolve(
  import.meta.dirname,
  '../../../../.nitpick/skills/create-order/references',
);
const SET_DIR = join(TEMPLATES_DIR, 'set');

const markdownNamesIn = (dir: string): string[] =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .sort();

const parseTemplate = (dir: string, name: string) =>
  parseOrderMarkdown(
    basename(name, '.md'),
    readFileSync(join(dir, name), 'utf8'),
  );

describe('create-order templates', () => {
  it('parses every top-level template with the order parser, body starting at Objective', () => {
    const names = markdownNamesIn(TEMPLATES_DIR);
    expect(names.length).toBeGreaterThan(0);

    for (const name of names) {
      const order = parseTemplate(TEMPLATES_DIR, name);
      expect(order.body).toMatch(/^## Objective\n/);
    }
  });

  it('resolves the order set into a valid dependency graph with stacked orders', () => {
    const names = markdownNamesIn(SET_DIR);
    expect(names.length).toBeGreaterThan(0);

    const orders = names.map((name) => parseTemplate(SET_DIR, name));

    expect(() => resolveOrderDag(orders)).not.toThrow();
    expect(orders.some((order) => order.parentSlug !== null)).toBe(true);
  });
});
