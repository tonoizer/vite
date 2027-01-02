/**
 * Renders a remote on a server with combinations of options, see `getCombinations()`. Every server
 * goes through the same life: the remote is offline at first, renders, changes, and the host changes
 * and restarts. To cover a new option, add a line with its values and use it below.
 */
import { cp } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { version } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { getCombinations } from './helpers/combinations';
import { bundledDev, createFederationTest, type AppOptions } from './helpers/federation';
import { pkg } from './helpers/workspace';

const combinations = getCombinations({
  apps: ['built', 'dev host', 'dev'],
  strategy: ['temp-file', 'vm'],
  entry: ['remoteEntry.js', 'mf-manifest.json'],
  query: ['', '?v=1.2/3'],
  shareStrategy: ['version-first', 'loaded-first'],
  imports: ['static', 'dynamic', 'loadRemote'],
  share: ['singleton', 'host-provided'],
  format: ['esm', 'commonjs'],
});

let appCount = 0;

// Older versions do not load remotes on the server in dev, and bundled dev does not build servers.
describe.runIf(Number.parseInt(version) >= 8 && !bundledDev)('a server renders a remote', () => {
  it.each(combinations)('%j', { timeout: 60_000 }, async (combination) => {
    const { apps, strategy, entry, query, shareStrategy, imports } = combination;
    const { builtApp, devApp } = await createFederationTest();
    const remoteName = `remote${++appCount}`;
    const store = pkg(
      'store',
      {
        version: '1.0.0',
        type: combination.format === 'esm' ? 'module' : 'commonjs',
        main: 'index.js',
      },
      {
        'index.js': `${combination.format === 'esm' ? 'export const names =' : 'exports.names ='} [];`,
      }
    );
    const federation = (isHost: boolean): AppOptions['federation'] => ({
      name: isHost ? `host${appCount}` : remoteName,
      shareStrategy,
      manifest: true,
      ssrEntryLoader: { strategy, maxAgeMs: 0 },
      dev: { remoteHmr: true },
      shared: {
        store: {
          singleton: true,
          ...(combination.share === 'host-provided' && !isHost ? { import: false } : {}),
        },
      },
    });

    const product = (name: string) => `import { names } from 'store';
      export const render = () => '${name} ' + names;`;
    const createRemote = (name: string) => ({
      files: {
        ...store,
        'main.js': '',
        'product.js': product(name),
        'entry-server.js': `export * from './product.js';`,
      },
      federation: { ...federation(false), exposes: { './product': './product.js' } },
      ssr: 'entry-server.js',
    });
    const builtRemote = apps !== 'dev' ? await builtApp(createRemote('Lamp')) : undefined;
    const devRemote = apps === 'dev' ? await devApp(createRemote('Lamp')) : undefined;
    const { origin } = (builtRemote ?? devRemote)!;

    const expose = `${remoteName}/product`;
    const load = {
      static: { statement: `import * as product from '${expose}';`, expression: 'product' },
      dynamic: { statement: '', expression: `await import('${expose}')` },
      loadRemote: {
        statement: `import { loadRemote } from '@module-federation/runtime';`,
        expression: `await loadRemote('${expose}')`,
      },
    }[imports];
    const entryServer = (suffix: string) => `
      import { names } from 'store';
      ${load.statement}
      if (!names.length) names.push('host');
      export const render = async () => {
        const { render } = ${load.expression};
        return render() + '${suffix}';
      };`;
    const hostApp = {
      files: { ...store, 'main.js': '', 'entry-server.js': entryServer('') },
      federation: federation(true),
      remotes: { [remoteName]: { origin, entry: entry + query } },
      viteConfig: { appType: 'custom' as const },
      ssr: 'entry-server.js',
    };
    const builtHost = apps === 'built' ? await builtApp(hostApp) : undefined;
    const devHost = apps !== 'built' ? await devApp(hostApp) : undefined;
    const render = async (): Promise<string> => {
      const module = builtHost
        ? await import(pathToFileURL(path.join(builtHost.outDir, 'entry-server.js')).href)
        : await devHost!.server.ssrLoadModule('/entry-server.js');
      return module.render();
    };
    const expectRender = (expected: string) =>
      expect.poll(render, { timeout: 5000 }).toBe(expected);

    // A failed static import is not tried again.
    if (imports !== 'static') {
      const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
      await expect(render()).rejects.toThrow();
      fetch.mockRestore();
    }
    await expectRender('Lamp host');

    let name = 'Lamp';
    // A server keeps what it imported from production, but not what it loads at runtime.
    if (devRemote || imports === 'loadRemote') {
      name = 'Chair';
      if (devRemote) await devRemote.writeFiles({ 'product.js': product(name) });
      else {
        const { outDir } = await builtApp(createRemote(name));
        await cp(outDir, builtRemote!.outDir, { recursive: true });
      }
    }
    await expectRender(`${name} host`);

    if (devHost) {
      await devHost.writeFiles({ 'entry-server.js': entryServer('!') });
      await expectRender(`${name} host!`);
      await devHost.server.restart();
      await expectRender(`${name} host!`);
    }
  });
});
