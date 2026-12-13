/**
 * Property tests for package resolution helpers, with Node's own ESM resolver as
 * the oracle for `exports` (conditions browser, import, module, default).
 *
 * - Forward: a specifier is available exactly when Node resolves it, and to the
 *   same file (#890 wildcard subpaths, #1548 subpath roots, #246 broken exports,
 *   null targets that block a condition or a pattern).
 * - Reverse: every specifier `getPackageExportSpecifiersForFile` offers for a file
 *   resolves back to that file (#1443).
 * - Package names: encoding round-trips and yields one path segment; names are
 *   read from specifiers and node_modules paths (#323, pnpm layouts).
 */
import fc from 'fast-check';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { getNodeModulesSuffix, isNodeModulePath } from '../pathNormalization';
import {
  getInstalledPackageEntry,
  getPackageExportSpecifiersForFile,
  getPackageName,
  getPackageNameFromNodeModulePath,
  isPackageExportAvailable,
  packageNameDecode,
  packageNameEncode,
} from '../packageUtils';
import { numRuns } from './propertyRuns';

const NUM_RUNS = numRuns(400);
const CONDITIONS = ['browser', 'import', 'module', 'default'];

const targetFiles = ['./a.js', './b.mjs', './dist/c.js', './dist/sub/d.js'];
const targetPatterns = ['./lib/*.js', './dist/*', './*.js', './x/*/y.js'];
const leaf = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...targetFiles, ...targetPatterns) },
  { weight: 1, arbitrary: fc.constant(null) }
);
// Not `node`: Node always enables it, the browser build never does.
const conditionName = fc.constantFrom(...CONDITIONS, 'require', 'worker', 'development');
const target: fc.Arbitrary<unknown> = fc.letrec<{ target: unknown }>((tie) => ({
  target: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    leaf,
    fc.array(tie('target'), { minLength: 1, maxLength: 2 }),
    fc
      .uniqueArray(conditionName, { minLength: 1, maxLength: 3 })
      .chain((keys) =>
        fc
          .tuple(...keys.map(() => tie('target')))
          .map((values) => Object.fromEntries(keys.map((key, index) => [key, values[index]])))
      )
  ),
})).target;
const subpathKeys = ['.', './a', './b', './dist/*', './*', './sub/*.js', './x/*', './lib/*'];
const exportsField = fc.oneof(
  fc.constantFrom(...targetFiles),
  fc
    .uniqueArray(fc.constantFrom(...subpathKeys), { minLength: 1, maxLength: 4 })
    .chain((keys) =>
      fc
        .tuple(...keys.map(() => target))
        .map((values) => Object.fromEntries(keys.map((key, index) => [key, values[index]])))
    )
);
const requests = ['', '/a', '/b', '/dist/q', '/dist/sub/d', '/z', '/sub/r.js', '/x/m', '/lib/n'];
// Every file a target above can produce for one of the requests.
const packageFiles = [
  'a.js',
  'b.mjs',
  'dist/c.js',
  'dist/sub/d.js',
  ...[
    'a',
    'b',
    'q',
    'z',
    'm',
    'n',
    'sub/d',
    'sub/r.js',
    'dist/q',
    'dist/sub/d',
    'x/m',
    'lib/n',
  ].flatMap((match) => [`${match}.js`, `lib/${match}.js`, `dist/${match}`, `x/${match}/y.js`]),
];

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mf-exports-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Fixture = { project: string; packageDir: string; name: string; exportsField: unknown };

function writeFixture(index: number, field: unknown): Fixture {
  const project = path.join(root, `p${index}`);
  const name = `pkg${index}`;
  const packageDir = path.join(project, 'node_modules', name);
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(
    path.join(project, 'package.json'),
    JSON.stringify({ name: `project${index}`, dependencies: { [name]: '1.0.0' } })
  );
  writeFileSync(
    path.join(packageDir, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', exports: field })
  );
  for (const file of packageFiles) {
    mkdirSync(path.dirname(path.join(packageDir, file)), { recursive: true });
    writeFileSync(path.join(packageDir, file), '');
  }
  return { project, packageDir, name, exportsField: field };
}

/** Resolves every [project, specifier] pair with Node: a file path, or null. */
function resolveWithNode(queries: Array<[string, string]>): Array<string | null> {
  const queryFile = path.join(root, 'queries.json');
  writeFileSync(queryFile, JSON.stringify(queries));
  const script = `
    import { readFileSync } from 'node:fs';
    import { fileURLToPath, pathToFileURL } from 'node:url';
    const results = JSON.parse(readFileSync(process.argv[1], 'utf8')).map(([project, specifier]) => {
      try {
        return fileURLToPath(import.meta.resolve(specifier, pathToFileURL(project + '/package.json')));
      } catch {
        return null;
      }
    });
    process.stdout.write(JSON.stringify(results));`;
  const output = execFileSync(
    process.execPath,
    [
      '--experimental-import-meta-resolve',
      '--conditions=browser',
      '--conditions=module',
      '--input-type=module',
      '-e',
      script,
      queryFile,
    ],
    { maxBuffer: 1 << 26 }
  );
  return JSON.parse(output.toString());
}

describe('package exports resolution matches Node', () => {
  const fixtures = fc
    .sample(exportsField, { numRuns: Math.max(1, Math.round(NUM_RUNS / 3)), seed: 20261212 })
    .map((field, index) => writeFixture(index, field));
  const queries: Array<[string, string]> = fixtures.flatMap(({ project, name }) =>
    requests.map((request): [string, string] => [project, `${name}${request}`])
  );
  const nodeResults = resolveWithNode(queries);
  const cases = queries.map(([project, specifier], index) => ({
    project,
    specifier,
    fixture: fixtures[Math.floor(index / requests.length)],
    node: nodeResults[index],
  }));
  const resolveOurs = (specifier: string, cwd: string) => {
    const opts = { cwd, conditions: CONDITIONS, resolveSubpathWithRequire: false };
    return isPackageExportAvailable(specifier, opts)
      ? (getInstalledPackageEntry(specifier, opts) ?? 'available without entry')
      : null;
  };

  it('resolves the same file as Node, or rejects what Node rejects', () => {
    const mismatches = cases
      .filter(({ specifier, project, node }) => resolveOurs(specifier, project) !== node)
      .map(({ specifier, project, fixture, node }) => ({
        specifier,
        exports: fixture.exportsField,
        node,
        ours: resolveOurs(specifier, project),
      }));
    expect(mismatches).toEqual([]);
  });

  it('offers only specifiers that resolve back to the file', () => {
    const mismatches = cases.flatMap(({ project, fixture, node }) => {
      if (!node) return [];
      const file = path.relative(fixture.packageDir, node);
      const offered = getPackageExportSpecifiersForFile(fixture.name, file, {
        cwd: project,
        conditions: CONDITIONS,
        resolveSubpathWithRequire: false,
      });
      const wrong = offered.filter((specifier) => resolveOurs(specifier, project) !== node);
      return wrong.length ? [{ file, wrong, exports: fixture.exportsField }] : [];
    });
    expect(mismatches).toEqual([]);
  });

  it('exercises both resolvable and blocked specifiers', () => {
    const resolved = cases.filter(({ node }) => node !== null).length;
    expect(resolved).toBeGreaterThan(cases.length / 10);
    expect(cases.length - resolved).toBeGreaterThan(cases.length / 10);
  });
});

const packageNamePart = fc.stringMatching(/^[a-z0-9][a-z0-9._~-]{0,30}$/);
const packageName = fc.oneof(
  packageNamePart,
  fc.tuple(packageNamePart, packageNamePart).map(([scope, name]) => `@${scope}/${name}`)
);
const subpath = fc.array(fc.stringMatching(/^[a-zA-Z0-9._-]{1,12}$/), { maxLength: 3 });

describe('package name properties', () => {
  it('encodes to one path segment that decodes back to the name', () => {
    fc.assert(
      fc.property(packageName, subpath, fc.nat(4), (name, parts, repeat) => {
        // Long specifiers take the hashed form.
        const specifier = [name, ...parts].join('/') + '-x'.repeat(repeat * 20);
        fc.pre(!specifier.includes('_mf_'));
        const encoded = packageNameEncode(specifier);
        expect(encoded).toMatch(/^[^/@.-]+$/);
        expect(encoded.length).toBeLessThanOrEqual(90);
        expect(packageNameDecode(encoded)).toBe(specifier);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('reads the package name from a specifier with a subpath', () => {
    fc.assert(
      fc.property(packageName, subpath, (name, parts) => {
        expect(getPackageName([name, ...parts].join('/'))).toBe(name);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('reads the innermost package from node_modules paths, in any separator style', () => {
    fc.assert(
      fc.property(
        fc.array(packageName, { minLength: 1, maxLength: 3 }),
        subpath,
        fc.boolean(),
        fc.constantFrom('', '?v=123', '#hash'),
        (chain, parts, windows, suffix) => {
          const segments = chain.flatMap((name) => ['node_modules', ...name.split('/')]);
          let file = ['', 'repo', ...segments, ...parts, 'index.js'].join('/');
          if (windows) file = `C:${file.replace(/\//g, '\\')}`;
          expect(isNodeModulePath(file)).toBe(true);
          expect(getNodeModulesSuffix(file + suffix)).toBe(
            [...chain.at(-1)!.split('/'), ...parts, 'index.js'].join('/')
          );
          expect(getPackageNameFromNodeModulePath(file + suffix)).toBe(chain.at(-1));
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});
