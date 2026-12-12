# Fix history ledger

Every `fix:` commit in this repository's history (600), and how its bug is guarded today.
Generated from `git log`; the property mapping was reviewed by hand.

| Guard                                                       | Fixes |
| ----------------------------------------------------------- | ----- |
| Property test that states the bug's invariant               | 43    |
| Example, integration or e2e test added by the fixing commit | 478   |
| No test in the fixing commit                                | 79    |

Most fixes are plugin and build-pipeline behaviour (Vite hooks, generated runtime code, browser and SSR flows). Their invariants only hold in a real build, so they stay covered by the example, integration and e2e tests the fixes added. The property tests cover the pure modules where the same bug class kept coming back: the lexical scanner, the named-export and import scanners, HTML entry rewriting, option serialization, package `exports` resolution, shared-key matching, and path, URL and id helpers.

Property tests run in `pnpm test` with a quick default. For a deeper run: `FC_NUM_RUNS=20000 pnpm test`.

Oracles: Babel (`@babel/parser`) for JavaScript, JSX and TypeScript syntax; Node's own ESM resolver for package `exports`; the WHATWG URL parser and `node:path` for paths; `eval` round trips for serialization.

## Fixes guarded by a property test

"Replay" runs the property at the fix's parent commit and at the fix itself, or reverts the fix in today's code.

| Fix   | Commit    | Subject                                                                           | Property test                                             | Notes                                                                                               |
| ----- | --------- | --------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| #1595 | `3c241af` | fix: keep spread keywords as regex prefixes                                       | `codePositionMap.property`                                | replay: reverting the fix makes the property fail (`x = { ...void /re/ }`)                          |
| #1593 | `d9b661e` | fix: mask regex literals after `else` and `do`                                    | `codePositionMap.property`                                | replay: reverting the fix makes the property fail (`else /re/.test(b)`); found independently here   |
| #1538 | `79697d4` | fix: ignore assignments to a member named export in the shared export…            | `sharedNamedExports.property`                             | replay: passes before; at the fix fails on `x = a.export⏎const …` (fixed here)                      |
| #1456 | `04a4c30` | fix: preserve shared exports after nested templates and regex literal…            | `codePositionMap.property`                                | replay: fails before on `if (a) /re/`; at the fix only on `a.return / b` (fixed here)               |
| #1443 | `0e612a2` | fix: match path-derived shared entries by reversing the package's exports         | `packageUtils.property`                                   | replay: fails before, passes at the fix                                                             |
| #1365 | `d1682ea` | fix(ssr): ignore import-like text in comments and strings in the temp-file loader | `codePositionMap.property`                                |                                                                                                     |
| #1339 | `bea1d45` | fix: align aliased shared keys with runtime requests                              | `sharedKeyMatcher.property`                               |                                                                                                     |
| #1315 | `262e706` | fix: preserve singleton sharing with commented exports                            | `codePositionMap.property`, `sharedNamedExports.property` |                                                                                                     |
| #1302 | `db6c1dd` | fix: shorten chunk names to fix ENAMETOOLONG                                      | `runtimeHelpers.property`                                 | replay: fails before, passes at the fix                                                             |
| #1305 | `724ea52` | fix: detect minified star re-exports                                              | `sharedNamedExports.property`                             |                                                                                                     |
| #1212 | `bccd7f6` | fix: serialize method shorthand and skip native functions in runtime options      | `serializeRuntimeOptions.property`                        | replay: fails before on plain method shorthand; at the fix only on quoted method names (fixed here) |
| #1215 | `39ba3aa` | fix: align SSR and wildcard shared-key matching                                   | `sharedKeyMatcher.property`                               | replay: API absent before; at the fix fails on the import:false inconsistency (fixed here)          |
| #1213 | `c4b1354` | fix: format IPv6 Vite server.host in HTTP/WS origins                              | `pathUtils.property`                                      |                                                                                                     |
| #1211 | `c3dd2ee` | fix: inject federation init into attributed and uppercase head tags               | `htmlEntryUtils.property`                                 |                                                                                                     |
| #1206 | `0e67309` | fix: harden scanner and dependencies                                              | `codePositionMap.property`                                |                                                                                                     |
| #1201 | `f5b16d4` | fix: ignore members named export in object and type literals                      | `sharedNamedExports.property`                             | replay: fails before on a nested template; later bug classes at the fix                             |
| #1195 | `cf29900` | fix: preserve exports after scanner failure                                       | `sharedNamedExports.property`                             |                                                                                                     |
| #1189 | `d6a5b45` | fix: harden module import scanner                                                 | `codePositionMap.property`, `htmlEntryUtils.property`     |                                                                                                     |
| #1188 | `ef6edb3` | fix: fix shared export method detection                                           | `sharedNamedExports.property`                             |                                                                                                     |
| #1186 | `ee75ea6` | fix: ignore type-only imports in expose preflight                                 | `htmlEntryUtils.property`                                 |                                                                                                     |
| #1167 | `95602cd` | fix: make dev virtual IDs deterministic                                           | `runtimeHelpers.property`                                 | partial: in-process determinism only; cross-restart stability is not checked                        |
| #1165 | `c368e11` | fix: manage semicolonless JSX export scanning                                     | `codePositionMap.property`, `sharedNamedExports.property` |                                                                                                     |
| #1159 | `15da3d4` | fix: honor vite-ignore during dev transforms                                      | `htmlEntryUtils.property`                                 |                                                                                                     |
| #1111 | `f52dda9` | fix: invalidate stale shared-key cache                                            | `sharedKeyMatcher.property`                               |                                                                                                     |
| #1086 | `611c5f1` | fix: ignore export member method calls                                            | `sharedNamedExports.property`                             |                                                                                                     |
| #1010 | `b42a882` | fix: detect multi-declarator named exports                                        | `sharedNamedExports.property`                             | replay: fails before on a nested template; later bug classes at the fix                             |
| #1008 | `63c74d3` | fix: keep nested template literals from desyncing shared export scan              | `codePositionMap.property`, `sharedNamedExports.property` |                                                                                                     |
| #991  | `016f3d8` | fix: tolerate trailing commas in export lists during named-export detection       | `sharedNamedExports.property`                             | replay: fails before on a nested template; later bug classes at the fix                             |
| #979  | `49c0eb9` | fix: preserve singleton sharing for TypeScript generic exports                    | `sharedNamedExports.property`                             |                                                                                                     |
| #963  | `d3323c7` | fix: fix cold root remote imports                                                 | `htmlEntryUtils.property`                                 | partial: the import scanner it added; the cold-start plugin flow is not                             |
| #945  | `321d7db` | fix: bound SSR remote response body size                                          | `runtimeHelpers.property`                                 | replay: fails before, passes at the fix                                                             |
| #937  | `b53fd2e` | fix: fix scan complete flag when `default` gets reexported                        | `sharedNamedExports.property`                             | partial: `export { x as default }` is generated; `export { default } from` is not                   |
| #918  | `76e222d` | fix: resolve lazy shared providers                                                | `codePositionMap.property`                                | partial: the commit introduced the lexical scanner; the provider behaviour is e2e                   |
| #901  | `1124043` | fix: preserve repeated runtime plugin option values                               | `serializeRuntimeOptions.property`                        | replay: fails before on a repeated value; at the fix only on -0 (fixed here)                        |
| #898  | `b62aaee` | fix: support star re-exports in shared modules                                    | `sharedNamedExports.property`                             | replay: fails before; later bug classes at the fix                                                  |
| #893  | `1ecfcc1` | fix: infer publicPath "auto" for a relative Vite base                             | `pathUtils.property`                                      |                                                                                                     |
| #890  | `0a9ff20` | fix: resolve wildcard subpath patterns in package exports                         | `packageUtils.property`                                   |                                                                                                     |
| #856  | `ef786e3` | fix: ignore federated specifiers inside comments and strings                      | `codePositionMap.property`                                |                                                                                                     |
| #786  | `701a696` | fix: respect entryFileNames directory for bootstrap file output                   | `pathUtils.property`                                      | partial: import rebasing from the moved bootstrap file; deriving the directory is build-level       |
| #781  | `7963050` | fix: detect enum and destructuring exports when scanning shared named…            | `sharedNamedExports.property`                             |                                                                                                     |
| #593  | `a5ad203` | fix: handle scoped package names in remote string parsing                         | `runtimeHelpers.property`                                 |                                                                                                     |
| #529  | `658d130` | fix: improve transformIndexHtml to support CSP                                    | `htmlEntryUtils.property`                                 | partial: the rewrite to an external proxy script; the plugin wiring is covered by example tests     |
| #465  | `2c8eacb` | fix: manage race condition with html scripts                                      | `htmlEntryUtils.property`                                 | partial: every module entry is proxied; init ordering itself is an e2e concern                      |

## Fixes guarded by tests added in the fixing commit

- #1641 `06eb178` fix: prebundle type-hints plugin once: `index.test.ts`
- #1637 `5012e03` fix: emit preload data for React Router client builds: `entry.js`, `home.js`, `shared-plugins-app-build.test.ts` (+1)
- #1636 `c203464` fix: pass Webpack hosts their scope: `virtualRemoteEntry.test.ts`
- #1634 `1a83fc3` fix: resolve exported files using the same extension resolution logic as Vite: `host-provided-share-extensionless-exports-target.test.ts`, `packageUtils.test.ts`
- #1631 `3e45e2e` fix: skip unused dependency subpath shares: `virtualRemoteEntry.test.ts`
- #1632 `3cdb8d1` fix: order hostInit batches after resolution: `virtualRemoteEntry.test.ts`
- #1628 `6156c89` fix: warm the host init chain from the entry bootstrap: `pluginAddEntry.test.ts`
- #1626 `7690395` fix: avoid redeclaring chunk-scoped proxy aliases: `proxy-alias-deconflict.test.ts`
- #1618 `a2af9bb` fix: warn when an external share leaves the local fallback intact: `virtualRemoteEntry.test.ts`
- #1622 `7769f7d` fix: bind workspace shares synchronously in builds: `virtualShared_preBuild.test.ts`
- #1620 `1b984e4` fix: keep remote entry source maps valid on Vite 5-7: `remote-entry-isolation.test.ts`, `sourcemap.test.ts`, `controlChunkSanitizer.test.ts`
- #1619 `66d1310` fix: keep source map positions in rewritten modules: `sourcemap.test.ts`, `pluginAddEntry.test.ts`, `pluginLazyConsumeOnlyShares.test.ts` (+1)
- #1617 `b62d853` fix: don't retry initializeSharing in dev so an offline remote fails fast: `virtualRemoteEntry.test.ts`
- #1612 `994718d` fix: only rewrite HTML entries in generateBundle: `pluginAddEntry.test.ts`
- #1613 `bb1805b` fix: fail the build when a parse timeout leaves the share map incomplete: `pluginProxySharedModule_preBuild.test.ts`
- #1611 `c201d1e` fix: resolve SSR public paths and CommonJS containers: `ssrEntryLoader.runtime-commonjs.test.ts`
- #1607 `82a9d7e` fix: keep bundler ignore hints on the SSR shared module import: `pluginAddEntryExternalRuntime.test.ts`, `ssrVmStrategy.test.ts`
- #1604 `775bb8b` fix: wait for external runtime provider before warming remote entries: `pluginAddEntryExternalRuntime.test.ts`
- #1606 `3dc80ef` fix: skip ?url CSS assets: `cssModuleHelpers.test.ts`
- #1601 `435d809` fix: preload loaded-first remotes everywhere: `index.test.ts`, `pluginAddEntry.test.ts`
- #1602 `6e2e1d9` fix: preload startup remote manifests: `pluginAddEntry.test.ts`
- #1598 `11100d5` fix: seed prerequisites before deferred shares: `version-first-singleton-browser.test.ts`
- #1596 `55dc8ad` fix: skip React Router split-route inputs: `pluginAddEntry.test.ts`
- #1590 `69ab59e` fix: load only imported shares in remote builds and resolve alias-only shares: `coalesce-load-share.test.ts`, `pluginProxySharedModule_preBuild.test.ts`
- #1589 `a2d4895` fix: avoid pnpm store scans for path-based shared imports: `pluginProxyRemotes.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `pluginSSRRemoteEntry.test.ts` (+2)
- #1582 `04966f9` fix: emit configured remote entries in manifests: `manifest-remote-entries-browser.test.ts`, `pluginMFManifest.test.ts`
- #1581 `33a6e74` fix: isolate vm SSR remote contexts: `ssrVmStrategy.test.ts`
- #1579 `f5222af` fix: name the exports field in the error when a shared package has no root: `packageUtils.test.ts`
- #1577 `d6c4691` fix(ssr): build the published SSR remote entry in a dedicated environment: `ssr-dedicated-environment.test.ts`, `normalizeModuleFederationOption.test.ts`, `remoteConsumerTarget.test.ts`
- #1568 `8c6d6ca` fix(dev): keep a loaded version-first singleton over the pre-init snapshot: `dev-version-first-bound-share.test.ts`
- #1570 `3ab8085` fix: avoid reentrant VM linking deadlocks: `ssr-vm-reentrant-linking.test.ts`, `ssrVmStrategy.test.ts`
- #1572 `de88ed1` fix: keep named-export scan complete for an empty CommonJS re-export: `virtualShared_preBuild.test.ts`
- #1567 `f27d5eb` fix(manifest): fall back to package.json version for buildVersion: `pluginMFManifest.test.ts`
- #1566 `40eb3b8` fix: fix slow peer-singleton dependency walk: `pnpm-isolated-tooling-budget.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `pluginProxySharedModule_runtimeDependency.test.ts` (+2)
- #1564 `00fece1` fix(ssr): keep a remote's server entry off the host's runtime instance: `ssr-remote-entry-instance.test.ts`, `virtualRemoteEntrySSR.test.ts`
- #1561 `433f779` fix(ssr): revalidate redeployed remotes in ssrEntryLoader: `ssrEntryLoader.runtime-redeploy.test.ts`
- #1560 `d6fefab` fix: treat a dist chunk as the federation runtime only when it holds runtime modules: `entry.js`, `index.html`, `other-page.js` (+5)
- #1559 `eb98186` fix: judge server builds by the hook's environment in add-entry: `shared-plugins-app-build.test.ts`
- #1558 `764cb19` fix: evaluate a lazy chunk only after its static remotes are ready under loaded-first: `page.js`, `surface.js`, `loaded-first-static-browser.test.ts` (+1)
- #1555 `e716371` fix: relative exposes, async buildStart plugins, CSS entries and HEAD in dev: `async-build-start.test.ts`, `relative-exposes.test.ts`, `pluginAddEntry.test.ts`
- #1554 `f7fd989` fix: publish selected version-first shares before dependents evaluate: `entry.js`, `index.html`, `exposed-module.js` (+3)
- #1552 `bc710fc` fix(dev): invalidate the shared import map on the client graph only: `ssr-dev-shared-map-invalidation.test.ts`, `pluginProxySharedModule_preBuild.test.ts`
- #1551 `7b2cec3` fix: container get awaits init: `unawaited-init-host-browser.test.ts`, `virtualShared_preBuild.test.ts`
- #1550 `5e275b7` fix: preload the host init chain with entry injection and scan generated entry imports: `index.test.ts`, `pluginAddEntry.test.ts`
- #1549 `3209d36` fix: keep one React singleton across hosts sharing a page: `virtualRemoteEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #1548 `e5e32b9` fix: only materialize a shared subpath's root when the package exports it: `index.test.ts`
- #1546 `a575afa` fix(dev): materialize every shared subpath of a shared dependency: `virtualRemoteEntry.test.ts`
- #1545 `cbb967f` fix: bind import: false shares seeded after the dev wrapper evaluated: `virtualShared_preBuild.test.ts`
- #1534 `ad7c09e` fix: normalize Vite SSR runner module IDs: `pluginSSRRemoteEntry.test.ts`, `ssrEntryLoader.test.ts`
- #1533 `e7fea8b` fix: resolve SSR host runtime plugin imports: `pluginProxyRemoteEntry.test.ts`
- #1529 `19f8727` fix: evaluate only the selected version-first singleton: `index.js`, `index.js`, `version-first-singleton-browser.test.ts` (+2)
- #1531 `c74aa60` fix: fall back when ESM entry is missing: `ssrEntryLoader.test.ts`
- #1528 `09ced8f` fix: SSR shares import ESM entry: `ssrEntryLoader.test.ts`
- #1525 `3ea8712` fix: pre-bundle shares that only a dependency installs in dev: `shared-transitive-provider.test.ts`, `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts` (+1)
- #1523 `a7066bf` fix: guard SSR remote bootstrap when usedRemotes is unavailable: `pluginSsrRuntimeInit.test.ts`, `virtualRemotes.test.ts`, `virtualRuntimeInitStatus.test.ts`
- #1519 `c23814f` fix: skip remote imports that TypeScript drops when collecting remote dependencies: `entry.js`, `index.html`, `page.ts` (+2)
- #1518 `59b7acd` fix(ssr): import the building environment's host bootstrap from the SSR remote entry: `ssr-runtime-init.test.ts`
- #1517 `8606416` fix(ssr): let a remote the app registers replace the configured entry: `ssr-runtime-init.test.ts`
- #1514 `a8f0459` fix: resolve SSR wildcard shared subpaths: `ssrEntryLoader.test.ts`, `ssrVmStrategy.test.ts`
- #1513 `e57d5a6` fix: retry failed CSS assets correctly: `virtualExposes.test.ts`
- #1512 `5442bf3` fix: guard var remote container registration against global collisions: `pluginVarRemoteEntry.test.ts`
- #1511 `e64b0be` fix: honor resolve.conditions for workspace shares: `virtualShared_preBuild.test.ts`
- #1509 `5b73c2c` fix: keep filename out of the federation scope key: `virtualSharedInstanceIsolation.test.ts`
- #1508 `3b8308b` fix: materialize local shares after the shares they import: `localShareImports.test.ts`, `virtualRemoteEntry.test.ts`
- #1505 `6314401` fix: share compatible non-singleton versions with version-first: `pluginProxyRemoteEntry.test.ts`, `virtualRemoteEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #1502 `fe481a5` fix: detect active Start plugin for nested Vite roots: `pluginProxyRemoteEntry.test.ts`
- #1501 `f7894b8` fix: support named-only JSX runtime providers: `virtualShared_preBuild.test.ts`
- #1495 `070d803` fix: preserve shared imports from unshared subpaths of the same package: `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts`
- #1485 `7e1c46f` fix(manifest): advertise getPublicPath in the dev manifest: `pluginMFManifest.test.ts`
- #1484 `bc3ce60` fix(host-init): keep rewriting HTML assets after a .html chunk: `pluginAddEntry.test.ts`
- #1483 `134b7f2` fix(hmr): reset remote reconnect budget after a successful connection: `pluginDevRemoteHmr.test.ts`
- #1481 `2e621ce` fix: parse barrier stall, lazy map: `pluginModuleParseEnd.test.ts`
- #1476 `1187dd5` fix(ssr): initialize host runtime for plain runtime API calls: `host-build.test.ts`, `ssr-entry-loader-build.test.ts`, `ssr-runtime-init.test.ts`
- #1473 `d78b82c` fix: share host React in dev SSR: `ssrEntryLoader.test.ts`
- #1472 `1fb47b4` fix: skip the expose remote-dependency scan when no remotes are configured: `pluginProxyRemoteEntry.test.ts`
- #1471 `cbba1da` fix: stop the expose remote scan at local import() boundaries under loaded-first: `lazy-page.js`, `lazy-route-expose.js`, `pluginProxyRemoteEntry.test.ts`
- #1470 `243f79a` fix: seed host-init preloads from the app entry chunk, not any chunk named index: `pluginAddEntry.test.ts`
- #1467 `cc2c9ff` fix: build for Vite's default browser targets: `index.test.ts`
- #1464 `8cb1cc8` fix: retry failed deferred remote loads under loaded-first: `entry.js`, `index.html`, `loaded-first-static-browser.test.ts` (+1)
- #1465 `66efd45` fix: allow CSS asset retries after load failure: `virtualExposes.test.ts`
- #1458 `a824821` fix(ssr): resolve shared packages from the running server output instead of build-machine paths: `index.test.ts`, `ssrEntryLoader.rebase-shared.test.ts`
- #1457 `18abc97` fix: wait for a lazy chunk's static remotes before its import() resolves under loaded-first: `entry.js`, `index.html`, `page.js` (+2)
- #1453 `9a34720` fix(ssr): share ssrEntryLoader state across bundled module copies so revalidate() reaches the runtime plugin's caches: `ssrEntryLoader.test.ts`
- #1451 `ea548a7` fix: seed optional peers before consumers: `pluginModuleParseEnd.test.ts`, `sharedSource.test.ts`, `virtualRemoteEntry.test.ts`
- #1449 `9634ed7` fix: ignore local module/exports bindings in ESM shared entries: `virtualShared_preBuild.test.ts`
- #1447 `d2cc309` fix: prevent leaked shared lookup markers: `pluginModuleParseEnd.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `sharedSource.test.ts`
- #1433 `cab35f3` fix: confirm derived wildcard-subpath shares before treating them as shared: `pluginProxySharedModule_preBuild.test.ts`
- #1445 `e7a668b` fix: live lazy share CJS exports: `virtualShared_preBuild.test.ts`
- #1442 `e1152b1` fix: skip stubbed remote named-exports rewrite: `pluginRemoteNamedExports.test.ts`
- #1440 `6daf5d1` fix: arm idle timer on load: `pluginModuleParseEnd.test.ts`
- #1435 `25c17fb` fix: support bundledDev on federation remotes: `bundled-dev.test.ts`, `pluginDevRemoteHmr.test.ts`, `react.test.ts`
- #1432 `6bca74a` fix: renegotiate dev version-first singletons: `virtualRemoteEntry.test.ts`
- #1431 `563f677` fix: seed unbridged webpack non-singleton shares: `virtualRemoteEntry.test.ts`
- #1430 `34a8b64` fix: drop empty shared import-map entries: `virtualRemoteEntry.test.ts`
- #1426 `3edaa0d` fix: retry failed server remote loads: `virtualRemotes.test.ts`
- #1425 `098a261` fix: Load CommonJS SSR containers from manifests: `ssrEntryLoader.test.ts`
- #1422 `b8031f6` fix: emit the SSR exposes chunk for Rollup builds outside Nuxt: `pluginSSRRemoteEntry.test.ts`
- #1421 `0a8a5ce` fix: keep unawaited remote pending exports from crashing SSR servers: `virtualRemotes.test.ts`
- #1420 `9fd4193` fix: bind the SSR local fallback for remote-only singletons in dev: `index.test.ts`
- #1412 `1805ac0` fix: forward ssrEntryLoader maxAgeMs, fetchTimeoutMs, and fetchMaxBytes: `index.test.ts`, `normalizeModuleFederationOption.test.ts`
- #1416 `e78716f` fix: keep side effects of bootstrap entry re-import: `pluginAddEntry.test.ts`
- #1410 `98d3202` fix: restore SSR sync fallback for deferred entry-injected singletons: `ssr-deferred-entry-singleton.test.ts`, `virtualShared_preBuild.test.ts`
- #1408 `9f52991` fix: omit unemitted ssrRemoteEntry from manifest: `pluginMFManifest.test.ts`
- #1407 `87dca33` fix: omit unemitted ssrRemoteEntry from manifest: `pluginMFManifest.test.ts`
- #1406 `e20235e` fix: server envs inherit root ENV_TARGET: `index.test.ts`
- #1405 `e509f7d` fix: clear stale remote caches during SSR revalidation: `ssrEntryLoader.unversioned-revalidate.test.ts`, `ssrVmStrategy.test.ts`
- #1404 `ccfa79b` fix(ssr): skip re-entrant init() in the SSR remote entry: `virtualRemoteEntrySSR.test.ts`
- #1400 `e243b23` fix: track imported ids that have no ModuleInfo yet in the parse tracker: `pluginModuleParseEnd.test.ts`
- #1398 `8131f54` fix: preserve React singleton negotiation for prebuilt shares: `pluginProxySharedModule_preBuild.test.ts`
- #1397 `4ddffff` fix: mark seeded host singleton providers loaded: `virtualRemoteEntry.test.ts`
- #1394 `6dac760` fix: Inherit plugin-level shareScope fallback: `normalizeModuleFederationOption.test.ts`
- #1393 `76e856a` fix: resolve NodeNext star re-exports: `virtualShared_preBuild.test.ts`
- #1389 `104613e` fix: make Vite bundledDev safe for Module Federation: `bundled-dev.test.ts`
- #1388 `801fcf6` fix: default bundledDev to eager bundling: `index.test.ts`
- #1387 `4df582d` fix: materialize shared subpath roots on warm cache: `index.test.ts`
- #1383 `dfa7815` fix: clean up stale SSR VM module generations: `ssrEntryLoader.test.ts`, `ssrVmStrategy.test.ts`
- #1382 `cddccea` fix: skip imports the resolver throws on while scanning expose dependencies: `value-style-type-only-import.ts`, `pluginProxyRemoteEntry.test.ts`
- #1380 `33d807a` fix: avoid global replacement of SSR nested import URLs: `ssrEntryLoader.test.ts`
- #1379 `10fdb86` fix(ssr): clean up stale temp-file generations: `ssrEntryLoader.unversioned-revalidate.test.ts`
- #1376 `788b346` fix(ssr): apply resolvedShared to createRequire in remote SSR modules: `ssrEntryLoader.shared-require.test.ts`, `ssrEntryLoader.test.ts`, `ssrVmStrategy.test.ts`
- #1374 `97567a5` fix(ssr): report the error behind SSR strategy fallbacks: `ssrEntryLoader.test.ts`
- #1370 `ed9a70c` fix: leave import map importers unwrapped: `pluginLazyConsumeOnlyShares.test.ts`
- #1369 `ee55fd5` fix: seed shares behind unloaded providers: `virtualRemoteEntry.test.ts`
- #1366 `af6cac3` fix(ssr): let vm-evaluated remotes call createRequire(import.meta.url): `ssrVmStrategy.test.ts`
- #1368 `b39ef1b` fix: keep class-instance shared defaults wrapped: `virtualRemoteEntry.test.ts`
- #1360 `b3edb9b` fix: keep cached init on circular re-entry: `virtualRemoteEntry.test.ts`
- #1359 `235c64b` fix: label the federation codeSplitting group for Rolldown timing reports: `index.test.ts`, `packageUtils.test.ts`
- #1357 `a8e3551` fix: defer entry-injected singleton fallbacks: `entry-injected-singleton-browser.test.ts`, `deferredPrebuildHelper.test.ts`, `virtualShared_preBuild.test.ts`
- #1352 `3e255c5` fix: resolve shared packages through runtime dependents: `packageUtils.test.ts`
- #1353 `11b02ce` fix: track overlapping shared entry lookups: `sharedSource.test.ts`
- #1351 `e2ee58d` fix: ignore NODE_PATH for bundler package resolution: `shared-transitive-provider.test.ts`, `index.test.ts`, `helpers.ts` (+2)
- #1350 `f4d9481` fix: never resolve a consume-only stub: `virtualRemoteEntry.test.ts`
- #1349 `64314f8` fix: defer dynamic-only consume-only shares: `host-preview.spec.ts`, `pluginLazyConsumeOnlyShares.test.ts`, `virtualRemoteEntry.test.ts` (+1)
- #1347 `8ca0c85` fix: keep SSR loader out of multi-environment client builds: `ssr-entry-loader-build.test.ts`, `remoteConsumerTarget.test.ts`, `runtimePluginSpecifier.test.ts` (+1)
- #1346 `70009fb` fix: expose dts afterGenerate option: `normalizeModuleFederationOption.test.ts`
- #1345 `3a65cd8` fix: resolve virtual ids under bundledDev: `pluginProxyRemotes.test.ts`
- #1343 `3f6d2ed` fix: live binding for import:false exports: `virtualShared_preBuild.test.ts`
- #1342 `47752ab` fix: wrap bare remote imports from node_modules: `pluginRemoteNamedExports.test.ts`
- #1335 `5a1e99e` fix: preserve nested singleton React identity after #1333: `version-first-singleton-browser.test.ts`, `packageUtils.test.ts`, `virtualRemoteEntry.test.ts` (+1)
- #1338 `50e874d` fix: align allowNodeModulesSuffixMatch default with webpack and rspack: `shared-absolute-imports.test.ts`, `normalizeModuleFederationOption.test.ts`, `sharedSource.test.ts`
- #1340 `6018870` fix: coalesce non-eager loadShare wrappers into one chunk: `coalesce-load-share.test.ts`, `jsx-runtime.js`, `jsx-runtime.js` (+6)
- #1337 `12f66d8` fix: gate SSR entry loader out of client builds: `host-build.test.ts`, `index.test.ts`, `pluginProxyRemotes.test.ts` (+1)
- #1332 `8fddfe1` fix: resolve transitive shared fallbacks from their dependents: `shared-transitive-provider.test.ts`, `virtualShared_preBuild.test.ts`
- #1333 `3c28a8c` fix: keep seeded provider on same-version tie: `version-first-singleton-browser.test.ts`, `virtualRemoteEntry.test.ts`
- #1328 `cef906f` fix: honor noExternal for SSR runtime: `pluginSSRRemoteEntry.test.ts`
- #1325 `24f95ff` fix: defer shared bridging to getExposes to prevent init deadlock: `bundler-host.spec.ts`, `virtualRemoteEntry.test.ts`
- #1323 `9633e1a` fix: coalesce eager shared wrappers on the Rollup path too: `index.test.ts`
- #1322 `fd06ad0` fix: only seed the package root when importable: `pluginProxySharedModule_preBuild.test.ts`, `packageUtils.test.ts`, `sharedSource.test.ts` (+1)
- #1321 `d3fb556` fix: harden shared version inference: `normalizeModuleFederationOption.test.ts`
- #1318 `6a10d2d` fix: preserve shared module identity for absolute imports: `shared-absolute-imports.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `pathNormalization.test.ts` (+1)
- #1320 `22bd032` fix: preserve shared metadata for nested prefixes: `version-first-singleton-browser.test.ts`, `normalizeModuleFederationOption.test.ts`
- #1319 `81849a4` fix: warm entry graph before dev host init: `pluginAddEntry.test.ts`
- #1316 `0223ae9` fix: infer shared versions from the configured project and import: `shared-version-inference.test.ts`, `version-first-singleton-browser.test.ts`
- #1314 `3e19ac1` fix: preserve compatible import:false shared providers: `virtualRemoteEntry.test.ts`
- #1313 `432870a` fix: keep shared providers out of expose preloads: `host-preview.spec.ts`, `exposed-shared-provider.js`, `shared-deps.test.ts` (+1)
- #1312 `d99cde1` fix: keep adopted sibling providers: `virtualRemoteEntry.test.ts`
- #1310 `38c9c2b` fix: collect nested dynamic imports transitively: `pluginMFManifest.test.ts`, `cssModuleHelpers.test.ts`
- #1308 `61e1989` fix: adopt sibling-instance import:false providers: `virtualRemoteEntry.test.ts`
- #1304 `d03dfa8` fix: defer non-singleton fallbacks in custom share scopes: `virtualShared_preBuild.test.ts`
- #1301 `1bbb94e` fix: respect Vite environment consumer roles when resolving remote targets: `remoteConsumerTarget.test.ts`
- #1303 `d73448c` fix: initialize federation in custom Vite client environments via host-init injection: `pluginAddEntry.test.ts`
- #1300 `6493e51` fix: support workspace singletons in custom client environments: `index.test.ts`
- #1295 `e318eac` fix: allow provideExternalRuntime on exposing containers: `external-runtime.spec.ts`, `external-runtime.test.ts`, `index.test.ts`
- #1293 `fc13ada` fix: run the plugin's preload lists through build.modulePreload.resolveDependencies: `pluginAddEntry.test.ts`
- #1288 `1b10a14` fix: hand a loaded share back synchronously from get() so webpack eager consumers can take it: `virtualRemoteEntry.test.ts`
- #1290 `a902ce3` fix: always proxy a consume-only share, even from its own dependency: `pluginProxySharedModule_preBuild.test.ts`
- #1286 `06cd0b4` fix: defer singleton fallbacks in consuming remotes: `virtualRemoteEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #1283 `77c8e2f` fix: exclude every instance's remote entry from parse tracking: `build.ts`, `multi-instance-parse-deadlock.test.ts`, `index.test.ts`
- #1282 `f253ff4` fix: leave consume-only loadShare wrappers to the bundler's own chunking: `eager-manifest.spec.ts`, `shared-cache-deferred-exports.test.ts`, `index.test.ts` (+1)
- #1280 `a88137c` fix(ssr): invalidate ModuleRunner on manifest revalidation: `ssrEntryLoader.test.ts`
- #1279 `48e9a33` fix: coherent **prebuild** sibling resolve for React family (patch skew #527): `entry.js`, `index.html`, `client.js` (+12)
- #1275 `ce1eb82` fix: keep React DOM fallbacks coherent: `pluginAddEntry.test.ts`, `virtualRemoteEntry.test.ts`
- #1273 `92b56b7` fix: leave eager shares out of the pending-share seed barrier: `virtualRemoteEntry.test.ts`
- #1271 `5951c63` fix: skip manifest entry prefetch: `pluginAddEntry.test.ts`
- #1270 `582f2cd` fix: defer non-eager share wrappers in expose asset closures: `eager-manifest.spec.ts`, `pluginMFManifest.test.ts`
- #1268 `516923a` fix: coalesce eager shared wrappers: `index.test.ts`
- #1262 `e589fa0` fix: report current plugin version: `pluginMFManifest.test.ts`
- #1259 `70ffd72` fix: preserve nested multi-scope initialization: `virtualRemoteEntry.test.ts`
- #1257 `8b98656` fix: skip version-first preload of unimported roots: `entry.js`, `index.html`, `host-build.test.ts` (+4)
- #1256 `cdd4d26` fix: preserve equal-version singleton identity: `pluginProxyRemoteEntry.test.ts`
- #1254 `fb18e24` fix: manage cross-scope shared dependency materialization: `index.test.ts`
- #1246 `18a2394` fix: derive SSR entry filenames like the browser ones: `buildPaths.test.ts`, `virtualRemoteEntrySSR.test.ts`
- #1249 `8efef5d` fix: re-negotiate version-first singletons before host preload skip: `entry.js`, `index.html`, `index.js` (+7)
- #1248 `28f47f0` fix: debounce DTS development worker updates: `pluginDts.test.ts`
- #1244 `08f38ee` fix: serialize concurrent SSR VM linking: `ssrVmStrategy.test.ts`
- #1243 `a079a20` fix: keep lazy shared providers deferred: `pluginAddEntry.test.ts`, `pluginMFManifest.test.ts`, `pluginProxySharedModule_preBuild.test.ts`
- #1240 `5c2ac5b` fix(ssr): bust unversioned entry cache on revalidation: `ssrEntryLoader.test.ts`, `ssrEntryLoader.unversioned-revalidate.test.ts`
- #1238 `94355ea` fix: preserve shared cycles when runtime dependency scanning is incomplete: `pluginProxySharedModule_preBuild.test.ts`
- #1239 `decf044` fix: respect export conditions during runtime dependency scans: `pluginProxySharedModule_preBuild.test.ts`
- #1237 `8d91959` fix(ssr): preserve temp module identity in cycles: `ssrEntryLoader.test.ts`
- #1236 `eda232f` fix: include wildcard shared subpaths in pending preload: `virtualRemoteEntry.test.ts`
- #1233 `f2a7f1d` fix: follow directory imports to their index file when walking a shared package's runtime imports: `pluginProxySharedModule_preBuild.test.ts`
- #1227 `0615bf8` fix: decide unshared workspace cycle edges from runtime imports instead of manifests: `pluginProxySharedModule_preBuild.test.ts`, `virtualShared_preBuild.test.ts`
- #1230 `a6f0462` fix: skip another container's consume-only stub when bridging a shared provider: `virtualRemoteEntry.test.ts`
- #1224 `5e570e7` fix: isolate SSR temp cache per process: `ssrEntryLoader.test.ts`
- #1222 `48069d8` fix: preserve moduleParseTimeout 0: `normalizeModuleFederationOption.test.ts`
- #1228 `868db9a` fix: stop the installed-package lookup from looping forever on Node core module specifiers: `packageUtils.test.ts`
- #1221 `82013b2` fix: harden cyclic share resolution: `pluginProxySharedModule_preBuild.test.ts`, `virtualRemoteEntry.test.ts`
- #1220 `34a1342` fix: materialize the automatic JSX runtime share on a warm dev cache: `index.test.ts`
- #1218 `1207b09` fix: guard untyped SSR JSON and drop unused helpers: `ssrEntryLoader.test.ts`
- #1217 `4c390ed` fix: complete solid-js and zustand common shared subpaths: `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `normalizeModuleFederationOption.test.ts` (+1)
- #1216 `10f7248` fix: scope SSR init remotes and strip hash from SSR exposes filename: `pluginSSRRemoteEntry.test.ts`, `virtualRemoteEntrySSR.test.ts`, `virtualRuntimeInitStatus.test.ts` (+1)
- #1214 `54ba88d` fix: reset global alias regex lastIndex before shared-key matches: `pluginCheckAliasConflicts.test.ts`
- #1208 `fe9770b` fix: seed shares behind an unresolved runtime-only share before the entry: `pluginAddEntry.test.ts`, `virtualRemoteEntry.test.ts`
- #1210 `610af99` fix: keep cycle edges from unshared workspace packages off the loadShare glue: `pluginProxySharedModule_preBuild.test.ts`
- #1203 `2131d86` fix: keep walking shared dependency cycles past unresolvable dependencies: `pluginProxySharedModule_preBuild.test.ts`
- #1205 `7574c06` fix: declare exportModule once for eager workspace singletons: `virtualShared_preBuild.test.ts`
- #1199 `5734da0` fix: end type arguments at a line break in semicolon-less code: `typeArgumentScanner.test.ts`, `virtualShared_preBuild.test.ts`
- #1197 `c030ee2` fix: fix Deferred Singleton Initialization Ordering: `virtualShared_preBuild.test.ts`
- #1194 `3cdbc46` fix: handle Cyclic Shared Package Initialization: `pluginProxySharedModule_preBuild.test.ts`
- #1191 `92fafd9` fix: unwrap CJS Shared Module Exports: `virtualRemoteEntry.test.ts`
- #1178 `1699802` fix: keep runtime-registered shared providers: `virtualRemoteEntry.test.ts`
- #1182 `4973002` fix: skip shared dependency cycle rewrites: `pluginProxySharedModule_preBuild.test.ts`
- #1184 `219cfa3` fix: skip satisfy-checking import:false stubs: `virtualRemoteEntry.test.ts`
- #1180 `da35bbd` fix: respect eager shared fallback initialization: `virtualShared_preBuild.test.ts`
- #1177 `a7f5d35` fix: prevent shared package self-import rewrites: `pluginProxySharedModule_preBuild.test.ts`
- #1173 `c58d00e` fix: defer default-scope singleton fallback imports: `virtualShared_preBuild.test.ts`
- #1171 `ea089d6` fix: fall back to root index.html for dev entry injection: `dev-singleton-react.test.ts`
- #1168 `b336523` fix: clean up settled pending shared loads: `shared-cache-deferred-exports.test.ts`, `pluginAddEntry.test.ts`, `virtualRuntimeInitStatus.test.ts` (+1)
- #1162 `bfcad0a` fix: keep Lazy Remotes On Demand: `entry.js`, `index.html`, `lazy.js` (+4)
- #1160 `0218c32` fix: ignore package-manager protocol requiredVersion: `normalizeModuleFederationOption.test.ts`
- #1158 `32f1b28` fix: Keep React DOM Sharing Client-Safe: `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `pathNormalization.test.ts`
- #1157 `92e73b2` fix: hashed SSR remoteEntry filename matches browser entry: `pluginMFManifest.test.ts`, `pluginSSRRemoteEntry.test.ts`, `virtualRemoteEntrySSR.test.ts`
- #1155 `13da183` fix: warn when remote type omitted: `normalizeModuleFederationOption.test.ts`
- #1156 `66fce70` fix: expand react/ prefix in SSR loadShare and eager seed: `virtualRemoteEntry.test.ts`, `virtualRemoteEntrySSR.test.ts`
- #1152 `388d959` fix: cache repeated shared export inspections: `index.test.ts`, `virtualShared_preBuild.test.ts`
- #1151 `a06c002` fix: honor vite-ignore in HTML bootstrap: `pluginAddEntry.test.ts`
- #1148 `7243387` fix: preserve react/ as consumer namespace prefix: `pluginProxySharedModule_preBuild.test.ts`, `normalizeModuleFederationOption.test.ts`
- #1147 `5a7420f` fix: nested container loses host scope: `virtualRemoteEntry.test.ts`
- #1145 `afaf0be` fix: ignore import false shared placeholders: `virtualRemoteEntry.test.ts`
- #1143 `01e6e9d` fix: preserve named exports in CommonJS: `index.test.ts`
- #1134 `6ced539` fix: handle shared named import prebundling: `index.test.ts`
- #1133 `c4d83ac` fix: preserve linked shared source exclusions: `index.test.ts`
- #1132 `9183354` fix: manage bare remote side-effect imports: `virtualRemotes.test.ts`
- #1131 `c2e40c9` fix: improve remote preflight and bindings: `mixed-imports.js`, `remote-dependency-pending.test.ts`, `pluginProxyRemoteEntry.test.ts` (+1)
- #1130 `65528ee` fix: improve React remote refresh registration: `react.test.ts`
- #1123 `3a2cb49` fix: honor hashed filenames across bundlers: `pluginAddEntry.test.ts`
- #1120 `f36e154` fix: control missing import false warnings: `virtualShared_preBuild.test.ts`
- #1117 `2c00fbf` fix: preserve host-owned singleton cache: `virtualRemoteEntry.test.ts`
- #1116 `ea27351` fix: heal stale loadShare IDs directly: `index.test.ts`
- #1115 `a987c71` fix: fix up version-first cross-bundler singleton sharing: `virtualRemoteEntry.test.ts`
- #1114 `82939b9` fix: parallelize host preload waterfall: `pluginAddEntry.test.ts`
- #1113 `c5b5c32` fix: prefetch remote entries before init: `host-build.test.ts`, `pluginAddEntry.test.ts`
- #1110 `f4bbb0c` fix: parallelize independent shared preloads: `pluginAddEntry.test.ts`, `serializeRuntimeOptions.test.ts`, `virtualRemoteEntry.test.ts`
- #1109 `3c71c7d` fix: fix dev cold-start import:false shares: `virtualRemoteEntry.test.ts`
- #1107 `46ea099` fix: preload remote-only dev singleton wrappers before entry import: `dev-singleton-react.test.ts`, `pluginAddEntry.test.ts`
- #1106 `76399b1` fix: mirror remote snapshots under their real container name: `virtualRemoteEntry.test.ts`
- #1103 `28de1a0` fix: stabilize dev-singleton integration cleanup: `dev-singleton-react.test.ts`
- #1102 `54b09d0` fix: exclude workspace sources from hydration fallback: `pluginAddEntry.test.ts`
- #1099 `e8b88ff` fix: `loaded-first` static remote evaluation: `exposed-module.js`, `entry.js`, `index.html` (+9)
- #1098 `b84b1bb` fix: detect minified Webpack shared providers: `virtualRemoteEntry.test.ts`
- #1094 `2d139ee` fix: only patch svelte in svelte application: `pluginAddEntry.test.ts`
- #1092 `a3b9a48` fix: include expose static closures in federation manifests: `build.test.ts`, `pluginMFManifest.test.ts`
- #1091 `49b8445` fix: treat `$`-prefixed minified names as real identifiers: `proxy-alias-deconflict.test.ts`, `controlChunkSanitizer.test.ts`
- #1089 `d130700` fix: serve browser remote entries in dev: `pluginAddEntry.test.ts`
- #1087 `23cc511` fix: defer remote singleton fallback imports: `virtualShared_preBuild.test.ts`
- #1083 `2a192a9` fix: await both SSR share-load queues: `pluginAddEntry.test.ts`
- #1082 `5c7a22f` fix: preserve React isolation for worker SSR: `virtualRemoteEntry.test.ts`
- #1081 `3c38c7f` fix: preserve tree-shaking environment cache isolation: `virtualShared_preBuild.test.ts`
- #1080 `d350839` fix: scope shared caches per SSR environment: `virtualRemoteEntry.test.ts`, `virtualRemoteEntrySSR.test.ts`, `virtualRemotes.test.ts`
- #1079 `77dd744` fix: isolate remote caches across environments: `virtualRemotes.test.ts`, `virtualRuntimeInitStatus.test.ts`
- #1072 `3a9b139` fix: isolate react-server share cache from client/ssr environments: `virtualRemoteEntry.test.ts`, `virtualRuntimeInitStatus.test.ts`
- #1067 `4e9d6fd` fix: avoid Webpack provider init deadlock: `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `virtualRemoteEntry.test.ts`
- #1068 `65408dc` fix(ci): build package before integration tests: `dev-singleton-react.test.ts`
- #1066 `c8465b8` fix: fix cold-start nested remote imports: `index.test.ts`
- #1065 `9abe5ba` fix: fix up React Router wrapping: `pluginAddEntry.test.ts`
- #1058 `f43b104` fix: contain runtime-only share provider failure in init: `virtualRemoteEntry.test.ts`
- #1061 `1995e42` fix: reject remote init when share negotiation fails: `virtualRemoteEntrySSR.test.ts`
- #1062 `98a4cbf` fix: resolve directory imports in the entry shared-import scan: `index.test.ts`
- #1057 `e5a7112` fix: fix up React Router v8 wrapping: `pluginAddEntry.test.ts`
- #1054 `4a5ce33` fix: fix Vue HMR with checker: `vue.test.ts`
- #1051 `aa568f5` fix: fix SSR shared singleton resolution: `virtualRemoteEntrySSR.test.ts`
- #1047 `57b926c` fix: match zero-whitespace side-effect imports in SSR entries: `ssrEntryLoader.test.ts`
- #1043 `107223d` fix: allow independent expose loads without reintroducing Safari TLA races: `shared-cache-deferred-exports.test.ts`, `virtualExposes.test.ts`
- #1038 `bed27de` fix: revert accidental automatic dependency sharing: `normalizeModuleFederationOption.test.ts`
- #1039 `49a60b4` fix: isolate SSR entry emission by environment: `pluginSSRRemoteEntry.test.ts`
- #1035 `b833691` fix: preserve SSR entry during cleanup: `build.test.ts`, `pluginSSRRemoteEntry.test.ts`
- #1034 `40a0586` fix: resolve SSR loader when plugin is wrapped: `index.test.ts`
- #1032 `0fe3422` fix: namespace Vue template HMR rerender ids: `vue.test.ts`
- #1028 `6787df4` fix: honor eager workspace singleton exports: `virtualShared_preBuild.test.ts`
- #1026 `b4b1aeb` fix: defer npm non-singleton shared fallbacks: `virtualShared_preBuild.test.ts`
- #1025 `d55023b` fix: guard shared React mixed-mode dispatchers: `index.test.ts`, `pluginReactMixedModeGuard.test.ts`, `virtualShared_preBuild.test.ts`
- #1024 `09c08e5` fix: emit SSR entry during SSR builds: `pluginSSRRemoteEntry.test.ts`
- #1021 `a5a59d4` fix: reuse compatible non-singleton shared fallbacks: `host-preview.spec.ts`, `index.test.ts`, `virtualRemoteEntry.test.ts` (+1)
- #1020 `2af8929` fix: normalize publicPath for dev remote entry URL: `pluginProxyRemoteEntry.test.ts`
- #1019 `5b3fef3` fix: preserve ssrExternals during normalization: `pluginSSRRemoteEntry.test.ts`, `normalizeModuleFederationOption.test.ts`
- #1017 `36691ca` fix: derive runtime plugin version from dependency: `injectExternalRuntimeCorePlugin.test.ts`
- #1014 `a1c72c7` fix: keep `_` imports whose binding is referenced as a value: `controlChunkSanitizer.test.ts`
- #1013 `6daa574` fix: dynamically load eager shared map: `virtualRemoteEntry.test.ts`
- #1007 `4070ff8` fix: negotiate shared subpaths in SSR vm strategy: `ssrVmStrategy.test.ts`
- #1005 `c601e5a` fix: resolve host shared modules in dev SSR: `ssrEntryLoader.test.ts`
- #1004 `2d4bb1a` fix: contain side effects of shared export detection: `shared-deps-side-effects.test.ts`, `virtualShared_preBuild.test.ts`
- #1001 `946621f` fix: preserve public aliases for loadRemote: `index.spec.ts`, `virtualRemotes.test.ts`
- #1000 `13a59c1` fix: skip preloading dynamic-only remote exposes: `host-build.test.ts`, `virtualRemotes.test.ts`
- #995 `4d5b1ac` fix: complete import:false shared export analysis when the graph contains externals: `exposed-with-external.js`, `external-consumer.js`, `shared-deps.test.ts` (+1)
- #992 `8614338` fix: preserve shared mutable export bindings: `virtualShared_preBuild.test.ts`
- #987 `7ace9d1` fix: ignore member properties during CommonJS detection: `virtualShared_preBuild.test.ts`
- #982 `6eb404e` fix: propagate conditions through re-exports: `virtualShared_preBuild.test.ts`
- #980 `273a212` fix: resolve shared exports using per-environment conditions: `ssr-shared-exports.test.ts`, `index.test.ts`, `packageUtils.test.ts` (+2)
- #975 `8ed0f99` fix: optimize ESM-only shared singletons in dev (avoid raw CommonJS): `index.test.ts`
- #973 `8a2ba8a` fix: heal stale owner loadShare ids: `pluginProxySharedModule_preBuild.test.ts`, `virtualRemoteEntry.test.ts`, `virtualRuntimeInitStatus.test.ts` (+2)
- #971 `7abfca9` fix: cache normalized federation options per config: `index.test.ts`
- #969 `1936576` fix: resolve virtual html entries in dev bootstrap: `pluginAddEntry.test.ts`
- #967 `f1768e6` fix: preserve base path in development: `pluginAddEntry.test.ts`
- #965 `cf9745a` fix: fix React DOM optimizer race: `index.test.ts`
- #960 `83b978e` fix: fix up context paths and HMR: `pluginProxyRemoteEntry.test.ts`, `react.test.ts`
- #957 `694cb70` fix: preserve legacy shared subpath exports: `packageUtils.test.ts`, `virtualShared_preBuild.test.ts`
- #955 `cb0fa1c` fix: preserve shared packages’ internal imports: `index.test.ts`
- #953 `361cab5` fix: fix up import-false shared provider selection: `virtualRemoteEntry.test.ts`
- #950 `96166e8` fix: fix React HMR with base paths: `react.test.ts`
- #948 `96ba0ac` fix: exclude unoptimizable raw JSX shares: `index.test.ts`, `packageUtils.test.ts`
- #946 `a209bbb` fix: skip unavailable React compiler runtime: `dev-singleton-react.test.ts`, `index.test.ts`
- #926 `c9ddf95` fix: isolate generated federation configuration: `host-preview.spec.ts`, `remote-preview.spec.ts`, `host-build.test.ts` (+10)
- #940 `c34ca9d` fix: only add modulePreload tags when not disabled: `pluginAddEntry.test.ts`
- #939 `9fa1f33` fix: fix Vite 7 shared dependency optimization: `index.test.ts`
- #933 `31f1350` fix: prevent Vite dependency optimization waves: `index.test.ts`, `virtualShared_preBuild.test.ts`
- #928 `81723fa` fix: constrain development runner boundary: `pluginSSRRemoteEntry.test.ts`
- #927 `a1215b4` fix: isolate SSR state by host and share scope: `ssrEntryLoader.test.ts`, `ssrVmStrategy.test.ts`
- #925 `85516f4` fix: order React roots before subpaths: `virtualRemoteEntry.test.ts`
- #922 `701ee34` fix: solve errors in the examples: `dev-singleton-react.test.ts`, `index.test.ts`, `fetchWithTimeout.test.ts` (+4)
- #917 `f8c804f` fix: bound SSR remote fetches: `ssrEntryLoader.test.ts`
- #916 `ef9ae46` fix: handle circular SSR module graphs: `ssrEntryLoader.test.ts`
- #914 `2cb5cff` fix: optimize shared singleton React in dev: `dev-singleton-react.test.ts`, `index.test.ts`
- #912 `2af1236` fix: refresh nested remote dependencies before exposes: `pluginProxyRemoteEntry.test.ts`
- #907 `381fb82` fix: preserve remote aliases during resolution: `pluginProxyRemotes.test.ts`, `virtualRemoteEntry.test.ts`, `virtualRemotes.test.ts`
- #908 `2b7a84e` fix: report remote container names in manifest stats: `pluginMFManifest.test.ts`
- #905 `677c4df` fix: fix shared dependency initialization order: `virtualRemoteEntry.test.ts`
- #892 `1acc20c` fix: seed subpath shares before their package root: `virtualRemoteEntry.test.ts`
- #900 `b531c94` fix: preserve requiredVersion false in shared config: `normalizeModuleFederationOption.test.ts`, `virtualRemoteEntry.test.ts`
- #902 `5dce8bf` fix: identify var remote entry in production manifest: `pluginMFManifest.test.ts`
- #897 `561873b` fix: solve runtime host shared singleton race: `virtualRemoteEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #891 `fb19eb3` fix: prevent circular dependency via asset file imports in shared mod…: `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `pathNormalization.test.ts`
- #888 `6322fae` fix: fix transitive remote expose preloading: `entry.js`, `exposed-widget.js`, `index.html` (+2)
- #883 `909d84e` fix: reuse shared cache before loading: `index.spec.ts`, `remote-entry-isolation.test.ts`, `virtualRemoteEntry.test.ts` (+1)
- #879 `473c408` fix: preload exposed remote dependencies first: `entry.js`, `exposed-init.js`, `index.html` (+3)
- #880 `f38dada` fix: fix dev host auto init hash: `pluginProxyRemoteEntry.test.ts`
- #876 `0a1545b` fix: resolve DTS Runtime Plugin Path: `index.test.ts`
- #874 `19abe2c` fix: resolve remote init after import:false shared cache seeding: `shared-deps.test.ts`, `virtualRemoteEntry.test.ts`
- #869 `408917b` fix: harden dev runner endpoint validation: `pluginSSRRemoteEntry.test.ts`
- #870 `1aa1ae4` fix: unwrap namespace.default in prebuild named-exports branch: `virtualShared_preBuild.test.ts`
- #868 `dfc19ff` fix: stop build load hook from reading arbitrary filesystem paths: `index.test.ts`
- #867 `b7622df` fix(virtualExposes): broaden CSS dedup selector to match any existing stylesheet: `virtualExposes.test.ts`
- #866 `214264d` fix: await pending share loads before entry import in bootstrap: `shared-cache-deferred-exports.test.ts`, `pluginAddEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #859 `907c08d` fix: publish SSR federation artifacts in multi-environment builds: `pluginMFManifest.test.ts`, `pluginSSRRemoteEntry.test.ts`, `ssrEntryLoader.test.ts` (+1)
- #862 `831cf55` fix: preserve default-scope shared cache aliases: `shared-deps.test.ts`, `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts` (+3)
- #864 `34f90bf` fix: fix workspace singleton named exports: `index.test.ts`, `pluginDevRemoteHmr.test.ts`, `virtualShared_preBuild.test.ts`
- #860 `c3d6ed6` fix: resolve workspace packages with dual ESM/CJS exports to ESM entry: `virtualShared_preBuild.test.ts`
- #861 `3bfe17c` fix: exclude singleton react from dev optimizeDeps: `index.test.ts`
- #854 `00d1940` fix: resolve manifest remoteEntry to the container, not a same-named expose: `pluginMFManifest.test.ts`, `pluginVarRemoteEntry.test.ts`, `bundleHelpers.test.ts`
- #852 `9dce99f` fix: handle boolean Vite watch config: `index.test.ts`
- #848 `fe1ce7f` fix: serve default remoteEntry in dev: `pluginAddEntry.test.ts`, `pluginMFManifest.test.ts`
- #843 `5baa9be` fix: manage default share key compatibility: `virtualRuntimeInitStatus.test.ts`
- #841 `fc1f67b` fix: select import:false shared providers by strategy: `shared-deps.test.ts`, `index.test.ts`, `virtualRemoteEntry.test.ts`
- #840 `21b83e6` fix: surface SSR entry HTTP errors: `ssrEntryLoader.test.ts`
- #839 `77891fe` fix(ssr): initialize host before Vue and remote entries: `index.test.ts`, `pluginAddEntry.test.ts`
- #837 `fa5f2c1` fix: normalize trailing slash shares: `pluginProxySharedModule_preBuild.test.ts`, `normalizeModuleFederationOption.test.ts`
- #835 `b791a01` fix(ssr): ensure host initialization runs before hydration for SSR hosts without index.html: `pluginAddEntry.test.ts`
- #834 `cdd33cb` fix: fix dev manifest hashed remote entry: `pluginMFManifest.test.ts`
- #830 `ef9a8c4` fix: prefer installed shared version over requiredVersion: `normalizeModuleFederationOption.test.ts`
- #828 `277fb09` fix: reuse singleton share cache aliases: `virtualRemoteEntry.test.ts`
- #827 `2b28cf9` fix: rethrow failed dev remote loads: `virtualRemotes.test.ts`
- #825 `5624ab7` fix: bind acyclic workspace shared singletons eagerly when consumed by a peer (#823): `virtualShared_preBuild.test.ts`
- #822 `a1acd11` fix: use share scope in loadShare cache key to prevent cross-scope collisions: `shared-deps.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `packageUtils.test.ts` (+2)
- #819 `e555bcb` fix: fix cyclic workspace singleton sharing: `host-preview.spec.ts`, `virtualRemoteEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #820 `53ce1b7` fix: fix up React federation order edge case: `index.test.ts`
- #816 `8f51f8b` fix: correct the HMR plugin name for @vitejs/plugin-react-swc: `hmrAdapterRegistry.test.ts`, `react.test.ts`
- #815 `d936ec3` fix: solve optimizeDeps clash: `index.test.ts`
- #814 `17ab1a7` fix: improve hostInit browsers support: `host-build.test.ts`, `pluginAddEntry.test.ts`
- #810 `3be70e2` fix: reduce host bootstrap waterfall with modulepreload: `pluginAddEntry.test.ts`
- #807 `34aaea5` fix: order shared dependency preload: `virtualRemoteEntry.test.ts`
- #809 `13c5db2` fix(manifest): advertise types archive url in mf-manifest: `pluginMFManifest.test.ts`
- #808 `e769aa7` fix: fix dev remote proxy exports: `virtualRemotes.test.ts`
- #803 `75b9bba` fix: allow additional whitespace in preload-helper regex: `index.test.ts`
- #800 `d71ac48` fix: avoid duplicate react with redux: `index.test.ts`
- #799 `5bf2274` fix: fix up React HMR: `pluginDevRemoteHmr.test.ts`
- #742 `b07ce14` fix: framework-agnostic remote exports, deferred loaded-first, and unified SSR gates: `pluginAddEntry.test.ts`, `pluginProxyRemotes.test.ts`, `pluginRemoteNamedExports.test.ts` (+4)
- #791 `95879f8` fix: add missing manifest additionalData: `pluginMFManifest.test.ts`
- #790 `1784853` fix: await nested remote static imports: `pluginRemoteNamedExports.test.ts`, `virtualRemotes.test.ts`
- #789 `14e364e` fix: fix Vue loaded-first static imports: `virtualRemotes.test.ts`
- #782 `3a6b8a5` fix: fix up Nuxt dev bootstrap loop: `pluginAddEntry.test.ts`
- #775 `e0fc8b9` fix: handle cached shared subpath optimization: `index.test.ts`, `pluginAddEntry.test.ts`, `VirtualModule.test.ts`
- #774 `18d4f08` fix: use explicit shared subpath fallback: `pluginProxySharedModule_preBuild.test.ts`
- #766 `11416ea` fix: isolate __vite_preload helper into its own chunk to break shared-singleton loadShare deadlock: `index.test.ts`
- #773 `4b7a407` fix: use public federation runtime names: `remote-entry-isolation.test.ts`, `pluginSSRRemoteEntry.test.ts`, `virtualRemoteEntry.test.ts` (+1)
- #772 `b292da7` fix: detect shared named exports from configured import source: `virtualShared_preBuild.test.ts`
- #771 `fb294be` fix: walk static-import graph when collecting expose async assets: `cssModuleHelpers.test.ts`
- #759 `0aea9b6` fix: fix duplicate named remote helper: `pluginRemoteNamedExports.test.ts`
- #757 `ff58a7e` fix: fix Vue sharing and assets: `pluginMFManifest.test.ts`, `pluginProxySharedModule_preBuild.test.ts`
- #758 `614eac8` fix: fix shared cache version keys: `shared-deps.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `virtualRemoteEntry.test.ts` (+1)
- #748 `4727b69` fix: improve shared runtime isolation: `normalizeModuleFederationOption.test.ts`
- #751 `c2bfdbe` fix: content-hash bootstrap entry asset: `pluginAddEntry.test.ts`
- #741 `dfeb453` fix: fix up loaded-first config: `virtualRemotes.test.ts`
- #739 `bd398fa` fix: resolve scoped remote names: `virtualRemotes.test.ts`
- #723 `e722d70` fix(ssr): load federated remotes in general Vite SSR setups: `pluginSSRRemoteEntry.test.ts`, `ssrEntryLoader.test.ts`
- #737 `4396d61` fix: host bootstrap respects shareStrategy and tolerates offline remotes: `pluginAddEntry.test.ts`
- #736 `4f590bd` fix: solve circular remote import deadlock: `host-build.test.ts`, `pluginAddEntry.test.ts`, `pluginRemoteNamedExports.test.ts`
- #735 `b170151` fix: fix up loaded-first support: `virtualRemoteEntry.test.ts`, `virtualRemotes.test.ts`
- #734 `68e1492` fix: fix HTML input federation bootstrap build: `build.test.ts`, `css-remote-entry.test.ts`, `indexProd.html` (+4)
- #727 `b975258` fix: fix dev remote browser Hydration: `virtualRemotes.test.ts`
- #726 `8e90aad` fix: preserve exports for exposed inputs: `pluginAddEntry.test.ts`
- #722 `8c162ff` fix: improve Nuxt SSR logic: `index.test.ts`, `pluginAddEntry.test.ts`, `normalizeModuleFederationOption.test.ts`
- #712 `91aeac4` fix: resolve parent package version for shared subpath keys: `normalizeModuleFederationOption.test.ts`
- #716 `d1ee72d` fix: change htmlFileNames logic: `pluginAddEntry.test.ts`, `ssrEntryLoader.test.ts`, `virtualRuntimeInitStatus.test.ts`
- #709 `532a3b0` fix: register shared subpath during early init: `index.test.ts`
- #704 `9623f26` fix: refactor export of named export to avoid reserved words conflict: `virtualShared_preBuild.test.ts`
- #702 `09e9243` fix: fix import-false shared export race: `virtualShared_preBuild.test.ts`
- #701 `7e3c839` fix: fix up proxy and findById logic: `index.test.ts`, `VirtualModule.test.ts`
- #698 `742dddc` fix: restore async loadShare fallback for import:false shared modules: `shared-deps.test.ts`, `normalizeModuleFederationOption.test.ts`, `virtualRemoteEntry.test.ts` (+1)
- #696 `f67af4d` fix: skip host cache seeding for import:false modules during build: `virtualRemoteEntry.test.ts`
- #687 `3029397` fix: use protocol relative fallback origin: `pluginProxyRemoteEntry.test.ts`
- #679 `d3b2e6c` fix: fix symlinked workspace singleton sharing: `virtualShared_preBuild.test.ts`
- #685 `e070cd2` fix: fix up SystemJS shared proxy chunks: `host-build.test.ts`, `index.test.ts`, `pluginAddEntry.test.ts` (+1)
- #681 `9f78bc3` fix(vite): preserve singleton:true packages in excludeSharedSubDependencies: `pluginProxySharedModule_preBuild.test.ts`
- #683 `ebf4e10` fix: fix up workspace remote source resolution: `index.html`, `index.tsx`, `package.json` (+3)
- #669 `6656f43` fix: handle excluded shared keys and scoped remote names in dev bootstrap: `pluginAddEntry.test.ts`, `pluginMFManifest.test.ts`
- #665 `e04c925` fix: fix up host-only shared module cache seeding: `virtualRemoteEntry.test.ts`
- #666 `7181216` fix: respect shared subpath imports: `pluginProxySharedModule_preBuild.test.ts`, `virtualRemoteEntry.test.ts`
- #661 `731459a` fix: preserve import-false shared sub-dependencies in dev: `pluginProxySharedModule_preBuild.test.ts`
- #657 `33b9671` fix: fix up package resolution: `index.test.ts`, `pluginCheckAliasConflicts.test.ts`, `pluginDevRemoteHmr.test.ts` (+6)
- #655 `c52ea6a` fix(core): resolve version even when import is false: `pluginDevRemoteHmr.test.ts`, `normalizeModuleFederationOption.test.ts`
- #651 `78b9793` fix: improve Proxy invariants and SSR bootstrap wrapper for MF remotes: `pluginAddEntry.test.ts`, `virtualRemotes.test.ts`
- #653 `0521610` fix: shared React Fast Refresh proxy for cross-federation HMR: `pluginDevRemoteHmr.test.ts`
- #652 `8fb1cda` fix: prevent broadcast loop from MF-generated output files: `pluginDevRemoteHmr.test.ts`
- #642 `abdc888` fix: remove TS errors: `index.test.ts`, `pluginAddEntry.test.ts`, `pluginCheckAliasConflicts.test.ts` (+12)
- #640 `cbcedf0` fix: stabilize vite dts dev output: `pluginDts.test.ts`
- #629 `d5c35aa` fix: add backtick support to preload helper regex: `index.test.ts`
- #617 `c5a0a56` fix: avoid runtime name clashes with internalName: `index.test.ts`, `pluginProxyRemotes.test.ts`, `pluginRemoteNamedExports.test.ts` (+5)
- #622 `5b96313` fix: restrict remote named exports plugin to rolldown only: `pluginRemoteNamedExports.test.ts`
- #620 `db02310` fix(lit): add automatic sharing for export subpaths: `index.test.ts`, `virtualShared_preBuild.test.ts`
- #618 `193f8f5` fix: handle rolldown outputs more safely: `index.test.ts`
- #609 `d1efbd0` fix: expose imports run one-at-a-time: `virtualExposes.test.ts`
- #608 `601ec7e` fix: support lit shared subpaths: `pluginProxySharedModule_preBuild.test.ts`
- #605 `4c60947` fix: fix up race condition with missing await: `index.test.ts`
- #599 `27c7bf8` fix: preserve script execution order in dev HTML proxy: `pluginAddEntry.test.ts`
- #597 `554df6f` fix: fix up base paths in HTML proxy: `pluginAddEntry.test.ts`
- 4407aaa `4407aaa` fix: fix up base paths in HTML proxy: `pluginAddEntry.test.ts`
- #595 `587d012` fix: skip all federation plugins in test env: `index.test.ts`, `isTestEnv.test.ts`
- #589 `b1458c3` fix: constrain preload helper regex to avoid matching Stencil getScopeId function: `index.test.ts`
- #588 `7fdb7b0` fix: fix up host reload: `pluginDevRemoteHmr.test.ts`
- #578 `b2d29bb` fix: expand the example with the shared library and fixed: `host-preview.spec.ts`, `virtualRemoteEntry.test.ts`
- #582 `799c98e` fix(manifest): correctly preserve publicPath setting: `pluginMFManifest.test.ts`
- #577 `a6bbb6d` fix: strip base path in pre-order transformIndexHtml (#571): `pluginAddEntry.test.ts`
- #573 `e697f55` fix: run transformIndexHtml before Vite's devHtmlHook (#571): `pluginAddEntry.test.ts`, `htmlEntryUtils.test.ts`
- #568 `2b57fcf` fix: respect custom cacheDir in dev-await-shared-init transform (#566): `index.test.ts`
- #567 `335de84` fix: fix up shared export and singleton side-effect dedupe: `virtualShared_preBuild.test.ts`
- #563 `24f0878` fix: improve Astro React interop: `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `virtualRemoteEntry.test.ts` (+1)
- #562 `0829925` fix: `publicPath: auto` should be taken into account: `publicPath.test.ts`
- #558 `597a57b` fix: solve Angular edge cases: `index.test.ts`, `pluginRemoteNamedExports.test.ts`, `virtualShared_preBuild.test.ts`
- #557 `3706207` fix: handle JSX remote namespace import fallback: `pluginRemoteNamedExports.test.ts`
- #555 `b405394` fix: include singleton in manifest: `shared-deps.test.ts`
- #553 `3dabcb0` fix: honor official manifest options: `build.test.ts`, `index.test.ts`, `pluginMFManifest.test.ts` (+1)
- #537 `db4b452` fix: preserve named exports for remote modules in Rolldown (Vite 8): `pluginRemoteNamedExports.test.ts`
- #546 `d5ce5ff` fix: ignore manualChunks to prevent deadlocks: `index.test.ts`
- #531 `6a9ea50` fix: handle shared deps with import: false that are not locally installed: `index.test.ts`, `pluginProxySharedModule_preBuild.test.ts`, `normalizeModuleFederationOption.test.ts` (+2)
- #519 `36190d6` fix: use root-relative URLs: `htmlEntryUtils.test.ts`
- #525 `e736c7d` fix: skip loadShare optimizeDeps in Rolldown to preserve TLA: `index.test.ts`
- #523 `013954c` fix: stripEmptyPreloadCalls skipping non-empty preload helpers: `controlChunkSanitizer.test.ts`
- #514 `2c6c2b5` fix: honor shared import path overrides: `pluginProxySharedModule_preBuild.test.ts`, `virtualRemoteEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #515 `6123375` fix: fix up CSS injection with remote-entry path: `css-remote-entry.test.ts`, `host-build.test.ts`
- #513 `b579b25` fix: manage ESM-only shared packages: `virtualShared_preBuild.test.ts`
- #491 `1fa7088` fix: solve errors with mixing dev/prod React apps: `index.test.ts`
- #504 `16f790f` fix: add warn and ignore codeSplitting=false: `index.test.ts`
- #496 `84c4da2` fix: isolate remoteEntry from shared preload graph: `build.test.ts`, `remote-entry-isolation.test.ts`, `shared-deps.test.ts` (+2)
- #490 `6f13bc0` fix: fix up proxy chunk logic: `proxy-alias-deconflict.test.ts`
- #489 `905b371` fix: fix up stale shared version resolution: `normalizeModuleFederationOption.test.ts`
- #486 `e4af2ba` fix: prevent proxy alias name collisions 💥: `proxy-alias-deconflict.test.ts`
- #483 `6a53997` fix: fix up Solid preview shared runtime deadlock 🤯: `virtualRemoteEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #480 `f44c491` fix: improve local shared loading and init flow ✨: `pluginAddEntry.test.ts`, `virtualRemoteEntry.test.ts`, `virtualShared_preBuild.test.ts`
- #461 `02e023f` fix: preserve proxy import alias after Rollup deconflict: `proxy-alias-deconflict.test.ts`
- #454 `26b0fe3` fix: init virtual modules during build config: `virtualShared_preBuild.test.ts`
- #453 `649ee2b` fix: ensure virtual module directories exist before writes: `VirtualModule.test.ts`
- #402 `af103b7` fix(css): correctly extract CSS from the vite pipeline: `cssModuleHelpers.test.ts`
- #382 `37e7ae0` fix: prevent dts build crash: `pluginDts.test.ts`
- #359 `33af26a` fix: generated alias should not trigger warning: `pluginCheckAliasConflicts.test.ts`
- #336 `5ad9b5a` fix: improve error handling for missing shared modules: `VirtualModule.test.ts`
- #323 `0a45360` fix: correctly detect suffix for scoped packages with dots: `VirtualModule.test.ts`
- #246 `7704aa3` fix: create workaround for error in packages with wrong exports: `index.spec.ts`
- #191 `a8a0102` fix: manage implementation option + fix circular import issue: `normalizeModuleFederationOption.test.ts`

## Fixes without a test in the fixing commit

Mostly docs, examples, build configuration and release tooling.

- #1639 `6013dee` fix: resolve Nuxt Vue fallback
- #1547 `93102a5` fix: proxy shares before tsconfig-paths
- #1542 `ae90d57` fix: skip seeding dependents of deferred shares
- #1539 `f562bec` fix: keep solid-js wrapper synchronous
- #1536 `dac2621` fix: await share loads after expose import
- #1438 `f493018` fix: memoise peer singleton graph lookups
- #1418 `abb6e61` fix: skip dependents walk for unreachable packages
- #1234 `89342d5` fix: use portable pnpm filter syntax
- #1070 `1684e8b` fix(build): preserve pluginDts lazy loading
- #1050 `6afca3a` fix: prefer Vite SSR, fallback Node
- #1015 `06d5aba` fix: skip unavailable React DOM client
- #964 `e68f2c4` fix: fix React DOM optimizer race
- #944 `3774356` fix: harden SSR fetch abort fallback and memoize manifest graphs
- #747 `f5c5244` fix: avoid resolving aliases as packages
- #746 `4875dee` fix: lazy-load DTS plugin when enabled
- #718 `5f86506` fix: handle side-effect only modules in normalizeRuntimeShare
- #667 `593d1aa` fix: fix up shared deps Vite optimization interop
- #643 `63883f5` fix: remove Rollup/ESTree warnings
- #594 `dc0e52c` fix: handle malformed package.json during shared version resolution
- #475 `2392eb9` fix: resolve shared packages
- #470 `b898952` fix: expose ModuleFederationOptions
- #463 `a9aa373` fix: pin mfe/dts-plugin version
- #458 `f549170` fix: expose package.json in exports map
- #452 `7c0f2bf` fix: fix up SSR flow ✨
- #448 `c9c7f50` fix: fix up path resolution in monorepo projects
- #443 `af5200d` fix(pluginModuleParseEnd): replace fixed build timeout with idle timeout
- #447 `0ee41a4` fix: prevent race condition 🏎️ in parallel processes
- #441 `8e32bae` fix(ci): enforce trusted-publisher release semantics
- #440 `3c2c284` fix(ci): align trusted publisher environment casing
- #433 `d4cf18e` fix: solve clash with multiple federations
- #435 `d4cd256` fix: add lazy load for remotes
- #432 `ffc94c2` fix: improve lazy shared registration prevents deadlock
- #423 `c8d9c08` fix(examples): enable HMR for vite-vite example host and remotes
- #404 `1d24e1a` fix(virtual-modules): transitive dependency breaks PNPM
- #393 `dad36f2` fix: adjust renderBuiltUrl resolution for relative pathing
- #389 `d9f1f69` fix: solve plugins cannot resolve error
- #380 `6d1e94c` fix: run dts on generateBundle
- #371 `18692fb` fix: add peerDependencies for vite
- #373 `b25adec` fix: add-entry with renderBuiltUrl
- #363 `1955fdc` fix: use already-initialized runtime instance to avoid mixing ESM and CJS imports
- #355 `ce8a819` fix: removed a warning that falsely warns that getPublicPath is ignored
- #344 `245223f` fix: resolve warnings when building with sourcemaps enabled
- #333 `97a92fa` fix: sort all shared items to create deterministic builds when hashes are used
- #331 `68672d1` fix: check if html file exists before reading it
- #328 `f76706b` fix: prevent multiple processing of await plugin output
- #292 `d4608dd` fix: getting share item when package is only partially shared
- #301 `e9f65b9` fix: improve package resolution for pnpm environments (fixes #213)
- #294 `3ab3344` fix: searchPackageVersion package.json resolution
- #275 `860008a` fix: add shareScope attribute to usedRemotes in virtualRemoteEntry
- #267 `48ed976` fix: publicPath with 'auto' value.
- #259 `be3d4d9` fix: solve issue with filename !== remoteEntry
- #256 `8b399f7` fix: solve issue with location of __mf__virtual in monorepo
- #262 `70e031b` fix(manifest): public path
- #229 `1987443` fix: vite6.0.4
- #222 `fe601c1` fix: #210 #214 hack vite-plugin-top-level-await
- #215 `246b8ef` fix: App not works on custom local domain with shared dependencies
- #196 `b377cc0` fix: use vite server config for hostname
- #206 `4e6898f` fix: SvelteKit dev build is not working
- #193 `4ae3c09` fix: Inject hostInit as entry if there are no html entry files
- #182 `1660524` fix(deps): bump @module-federation/runtime version
- #174 `c1c5835` fix: #173
- #168 `34236c2` fix: #159 manage base config
- #167 `bbd0e5d` fix: issue with multiple init calls in remote
- #160 `fddfdd8` fix: solve issue during refresh
- #153 `33c137a` fix: increase compatibility during build process
- #150 `ef9bc5a` fix: remove extra dep
- #145 `1817082` fix: Increase compatibility
- #142 `6c47f37` fix: cjs imports requires extension
- #139 `23910d2` fix: keep cache inside node_modules by default to avoid problems with prettier and eslint
- #134 `2670d79` fix: hotfix manifest
- #135 `27d962d` fix: Increase compatibility
- #130 `6360a21` fix: changed shareStrategy property to optional in ModuleFederationOptions
- #122 `8ed7256` fix: Support empty entry JS in build mode.
- #100 `b9f7f93` fix: change TS type to solve a build issue
- #95 `0b760f6` fix: remove postinstall scripts
- #91 `b246f36` fix: manifest publicPath
- #90 `31ab3f9` fix: Partial development environment
- 8a734d4 `8a734d4` fix: remove wrong GH action
- #15 `6791cc6` fix(remoteEntry): fix the url error of remoteEntry.json and the error of the external library import
