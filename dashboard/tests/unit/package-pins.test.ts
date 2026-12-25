/**
 * Garden's pins are part of the architecture (ARCHITECTURE.md § 5): the 3D stack is pinned to
 * the versions proven together, and every tool web-client also uses is pinned to web-client's
 * own version, read from its file, so the two components never drift apart silently.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

type Manifest = {
  name: string;
  version: string;
  private: boolean;
  type: string;
  packageManager: string;
  engines: { node: string };
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

function json(relative: string): Manifest {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8')) as Manifest;
}

const dashboard = json('../../package.json');
const webClient = json('../../../web-client/package.json');
const VERSION = readFileSync(new URL('../../../VERSION', import.meta.url), 'utf8').trim();

const DEPENDENCIES = {
  astro: '7.2.10',
  '@astrojs/node': '11.1.5',
  '@astrojs/react': '6.0.5',
  react: '19.2.8',
  'react-dom': '19.2.8',
  three: '0.187.0',
  '@react-three/fiber': '9.8.2',
  '@react-three/drei': '10.7.9',
  tailwindcss: '4.3.5',
  '@tailwindcss/vite': '4.3.5',
  'openapi-fetch': '0.17.0',
  nanostores: '1.5.2',
  '@nanostores/react': '1.1.0',
};

const OWN_DEV_DEPENDENCIES = {
  '@types/react': '19.2.18',
  '@types/react-dom': '19.2.7',
  '@types/three': '0.187.0',
};

const SHARED_DEV_DEPENDENCIES = [
  'typescript',
  'vitest',
  '@vitest/coverage-v8',
  '@testing-library/react',
  '@testing-library/dom',
  'jsdom',
  '@playwright/test',
  'openapi-typescript',
  'eslint',
  '@eslint/js',
  'typescript-eslint',
  'prettier',
  'prettier-plugin-astro',
  'astro-eslint-parser',
  '@astrojs/check',
  '@types/node',
];

describe('the manifest', () => {
  it('names the package and its toolchain', () => {
    expect(dashboard.name).toBe('dashboard');
    expect(dashboard.private).toBe(true);
    expect(dashboard.type).toBe('module');
    expect(dashboard.packageManager).toBe('pnpm@11.25.0');
    // CI and install.sh enable the pnpm web-client names, so the two must not drift
    expect(dashboard.packageManager).toBe(webClient.packageManager);
    expect(dashboard.engines.node).toBe('>=24');
  });

  it('carries the release version', () => {
    expect(dashboard.version).toBe(VERSION);
  });
});

describe.each(Object.entries(DEPENDENCIES))('dependency %s', (name, version) => {
  it(`is pinned to ${version}`, () => {
    expect(dashboard.dependencies[name]).toBe(version);
  });
});

describe.each(Object.entries(OWN_DEV_DEPENDENCIES))('devDependency %s', (name, version) => {
  it(`is pinned to ${version}`, () => {
    expect(dashboard.devDependencies[name]).toBe(version);
  });
});

describe.each(SHARED_DEV_DEPENDENCIES)('devDependency %s', (name) => {
  it("is pinned to web-client's version", () => {
    const pinned = webClient.devDependencies[name];

    expect(pinned).toBeDefined();
    expect(dashboard.devDependencies[name]).toBe(pinned);
  });
});
