/**
 * Opens one app with combinations of options. Every pair of values in `options` is used together in
 * at least one app, because most bugs so far needed two of them. To cover a new option, add a line
 * with its values and use it in `start()`. What the page has to do stays the same for all of them.
 */
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import { getCombinations } from './helpers/combinations';
import { bundledDev, createFederationTest, type AppOptions } from './helpers/federation';
import { pkg } from './helpers/workspace';

const options = {
  serve: ['app', 'devApp'],
  shareStrategy: ['version-first', 'loaded-first'],
  entry: ['remoteEntry.js', 'mf-manifest.json', 'remoteEntry.var.js'],
  imports: ['static', 'dynamic'],
  base: [undefined, './', '/app/'],
  hostInitInjectLocation: ['html', 'entry'],
  format: ['esm', 'commonjs', 'star'],
  versions: ['same', 'newer host', 'newer remote', 'incompatible'],
  share: ['singleton', 'eager', 'host-provided', 'plain'],
  name: ['store', '@org/store'],
  location: ['node_modules', 'workspace'],
  remotes: ['one', 'two', 'nested', 'one offline'],
  html: ['plain', 'unusual'],
  chunkFileNames: [undefined, 'chunks/nested/[name]-[hash].js'],
  bundleAllCSS: [undefined, 'true'],
  subpaths: ['exports', 'files'],
} as const;

const combinations = getCombinations(options);
type Combination = (typeof combinations)[number];

const store = (name: string, version: string, format: Combination['format']) => {
  const load = `(globalThis.loads ??= []).push('${version}');`;
  const esm = `${load}
    export class Store { version = '${version}'; }
    export default new Store();
    export const version = '${version}';
    let count = 0;
    export const getCount = () => count;
    export const add = () => { count++; };`;
  const commonjs = `${load}
    Object.defineProperty(exports, '__esModule', { value: true });
    class Store { version = '${version}'; }
    exports.Store = Store;
    exports.default = new Store();
    exports.version = '${version}';
    let count = 0;
    exports.getCount = () => count;
    exports.add = () => { count++; };`;
  return pkg(
    name,
    { version, main: './index.js', type: format === 'commonjs' ? 'commonjs' : 'module' },
    format === 'star'
      ? {
          'index.js': `export * from './store.js'; export { default } from './store.js';`,
          'store.js': esm,
        }
      : { 'index.js': format === 'esm' ? esm : commonjs }
  );
};

interface State {
  version: string;
  versionAtLoad: string;
  button: string;
  isStore: boolean;
  count: number;
}

interface Result {
  result: State[];
  loads: string[];
  pluginOptions: unknown;
}

declare global {
  interface Window extends Result {}
}

const pluginOptions = { date: new Date(0), zero: -0, missing: undefined, nested: { list: [null] } };

const html = {
  plain: `<head><link rel="icon" href="data:," /></head>
    <body><p class="remote"></p><script type="module" src="/main.js"></script></body>`,
  unusual: `<!doctype html><HTML><HEAD lang="en"><link rel=icon href="data:,"></HEAD>
    <BODY><!-- <script type="module" src="/old.js"></script> --><p class="remote"></p>
    <SCRIPT data-text="a > b" type=module src=/main.js></SCRIPT></BODY></HTML>`,
};

// The page of another app, like the report of a bundle analyzer.
const emitHtml: Plugin = {
  name: 'emit-html',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'other.html', source: html.plain });
  },
};

const hostVersions = {
  same: '1.0.0',
  'newer remote': '1.0.0',
  'newer host': '1.1.0',
  incompatible: '2.0.0',
};

const ui = (storeName: string, directory: string, subpaths: Combination['subpaths']) =>
  pkg(
    'ui',
    {
      version: '1.0.0',
      type: 'module',
      main: './index.js',
      ...(subpaths === 'exports' ? { exports: { '.': './index.js', './*': './*.js' } } : {}),
      peerDependencies: { [storeName]: '*' },
    },
    {
      'index.js': `import store, { Store, version } from '${storeName}';
        export const versionAtLoad = version;
        export const isStore = store instanceof Store;`,
      'button.js': `import { versionAtLoad } from './index.js'; export const button = versionAtLoad;`,
    },
    directory
  );

async function start(combination: Combination) {
  const { serve, shareStrategy, entry, base, hostInitInjectLocation } = combination;
  const { format, versions, share, name, location } = combination;
  const { open, ...test } = await createFederationTest();
  const isWorkspace = location === 'workspace';
  const path = base === '/app/' ? base : '/';
  const warnings: string[] = [];
  let apps = 0;
  const warn = (message: string) => {
    // Rolldown logs this when our check for failed modules asks for a module that is still loading.
    if (!message.includes('cycle loading')) warnings.push(message);
  };

  const app = (
    federation: AppOptions['federation'],
    version: string,
    options: Partial<AppOptions>
  ) => {
    // All apps use one workspace package. Writing it again would disturb running dev servers.
    const uiFiles =
      isWorkspace && apps++
        ? {}
        : ui(name, isWorkspace ? '../packages' : 'node_modules', combination.subpaths);
    return test[serve]({
      ...options,
      links: isWorkspace ? { ui: '../packages/ui' } : {},
      files: {
        ...store(name, version, format),
        ...uiFiles,
        'state.js': `import { getCount, version } from '${name}';
          import { isStore, versionAtLoad } from 'ui';
          import { button } from 'ui/button';
          export const getState = () => ({ version, versionAtLoad, button, isStore, count: getCount() });`,
        'plugin.js': `export default (options) => {
          window.pluginOptions = options;
          return { name: 'plugin' };
        };`,
        ...options.files,
      },
      federation: {
        shareStrategy,
        hostInitInjectLocation,
        varFilename: 'remoteEntry.var.js',
        manifest: true,
        publicPath: base === '/app/' ? 'auto' : undefined,
        bundleAllCSS: combination.bundleAllCSS === 'true',
        runtimePlugins: [['./plugin.js', pluginOptions]],
        ...federation,
        shared: {
          [name]: {
            singleton: share !== 'plain',
            eager: share === 'eager' && !federation.exposes,
            requiredVersion: version.startsWith('2') ? '^2.0.0' : '^1.0.0',
            ...(share === 'host-provided' && federation.exposes ? { import: false } : {}),
          },
          [combination.subpaths === 'exports' ? 'ui/' : 'ui']: { singleton: share !== 'plain' },
        },
      },
      viteConfig: {
        base,
        build: {
          outDir: `dist${path}`,
          emptyOutDir: true,
          rollupOptions: { output: { chunkFileNames: combination.chunkFileNames } },
        },
        plugins: [emitHtml],
        customLogger: {
          info() {},
          warn,
          warnOnce: warn,
          error: warn,
          clearScreen() {},
          hasErrorLogged: () => false,
          hasWarned: false,
        },
      },
    });
  };

  const served = ({ origin }: { origin: string }) => ({
    origin: origin + path.slice(0, -1),
    entry,
    type: entry.endsWith('.var.js') ? ('var' as const) : ('module' as const),
  });
  const createRemote = (remoteName: string, remotes: AppOptions['remotes'] = {}) =>
    app(
      { name: remoteName, exposes: { './Widget': './widget.js' } },
      versions === 'newer remote' ? '1.1.0' : '1.0.0',
      {
        remotes,
        files: {
          'main.js': '',
          'widget.css': `.${remoteName} { color: rgb(1, 2, 3); }`,
          'print.css': `.${remoteName} { color: red !important; }`,
          'widget.js': `import './widget.css';
            import print from './print.css?url';
            globalThis.print = print;
            import { getState } from './state.js';
            ${Object.keys(remotes).map((other) => `import { getStates } from '${other}/Widget';`)}
            ${remotes.other ? '' : 'const getStates = () => [];'}
            const states = () => [getState(), ...getStates()];
            export { states as getStates };`,
        },
      }
    );

  const isSingle = combination.remotes.startsWith('one');
  const other = isSingle ? undefined : served(await createRemote('other'));
  const isNested = combination.remotes === 'nested';
  const remote = served(await createRemote('remote', isNested && other ? { other } : {}));
  const remotes = { remote, ...(other && !isNested ? { other } : {}) };
  const names = Object.keys(remotes);
  const load =
    combination.imports === 'static'
      ? names.map((key) => `import { getStates as ${key} } from '${key}/Widget';`).join('\n')
      : names
          .map((key) => `const { getStates: ${key} } = await import('${key}/Widget');`)
          .join('\n');
  const host = await app({ name: 'host' }, hostVersions[versions], {
    remotes: {
      ...remotes,
      // Nothing listens on this port, and the app does not use the remote.
      ...(combination.remotes === 'one offline'
        ? { offline: { origin: 'http://127.0.0.1:9', entry } }
        : {}),
    },
    files: {
      'index.html': html[combination.html],
      'main.js': `import { add } from '${name}';
          import { getState } from './state.js';
          ${load}
          add();
          window.result = [getState(), ${names.map((key) => `...${key}()`)}];`,
    },
  });

  const opened = await open({ origin: host.origin + (path === '/' ? path : `${path}index.html`) });
  await opened.waitFor(() => 'result' in window);
  const manifest = await (await fetch(`${host.origin}${path}mf-manifest.json`)).json();
  const entries = Object.values(remotes).map(({ origin }) => `${origin}/${entry}`);
  const otherPage = await (await fetch(`${host.origin}${path}other.html`)).text();
  return { ...opened, warnings, manifest, entries, otherPage };
}

// Bundled dev does not load the CSS of some remotes that are imported statically.
describe.skipIf(bundledDev).each(combinations)('$serve', (combination) => {
  it(JSON.stringify(combination), { timeout: 60_000 }, async () => {
    const { shareStrategy, share, versions } = combination;
    const usesRemote =
      versions === 'newer remote' && shareStrategy === 'version-first' && share !== 'host-provided';
    const version = usesRemote ? '1.1.0' : hostVersions[versions];

    const { page, pageErrors, consoleErrors, warnings, manifest, entries, otherPage } =
      await start(combination);
    // Read everything at once, because dev servers can reload the page for a new dependency.
    const handle = await page.waitForFunction(
      () =>
        'result' in window &&
        getComputedStyle(document.querySelector('p')!).color === 'rgb(1, 2, 3)' && {
          result: window.result,
          loads: window.loads,
          pluginOptions: window.pluginOptions,
        }
    );
    const { result, loads, ...received } = (await handle.jsonValue()) as Result;

    expect(pageErrors).toEqual([]);
    // The runtime reports offline remotes and singletons that do not satisfy a version.
    if (versions !== 'incompatible' && combination.remotes !== 'one offline')
      expect([...consoleErrors, ...warnings]).toEqual([]);
    expect(received.pluginOptions).toEqual(pluginOptions);
    expect(manifest.remotes.map(({ entry }: { entry: string }) => entry)).toEqual(
      expect.arrayContaining(entries)
    );
    // Dev servers do not emit files, and leave the shares of apps without exposes out.
    if (combination.serve === 'app') {
      expect(otherPage).toBe(html.plain);
      expect(manifest.shared).toContainEqual(
        expect.objectContaining({ name: combination.name, singleton: share !== 'plain' })
      );
    }
    const [host, ...remotes] = result;
    if (share === 'plain') {
      // Apps may use different copies, but not one that they do not accept.
      if (versions === 'incompatible') {
        expect(host).toMatchObject({ version, isStore: true });
        for (const remote of remotes)
          expect(remote).toMatchObject({ version: '1.0.0', isStore: true });
      }
    } else if (share !== 'eager' || versions !== 'newer remote') {
      // A host still uses its eager copy next to a newer one.
      const state = { version, versionAtLoad: version, button: version, isStore: true, count: 1 };
      expect([host, ...remotes]).toEqual([host, ...remotes].map(() => state));
      // Two remotes that provide the same newest copy can both evaluate theirs.
      const isTie = versions === 'newer remote' && combination.remotes === 'two';
      expect(isTie ? [...new Set(loads)] : loads).toEqual([version]);
    }
  });
});
