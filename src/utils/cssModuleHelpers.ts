import * as path from 'node:path';
import { getPreBuildLibImportId } from '../virtualModules';
import type { NormalizedModuleFederationOptions } from './normalizeModuleFederationOptions';

export type ViteChunkMetadata = {
  importedCss?: Set<string>;
  importedAssets?: Set<string>;
};

export type OutputChunkWithViteMetadata = {
  type: 'chunk';
  fileName: string;
  modules: Record<string, unknown>;
  dynamicImports: string[];
  code?: string;
  name?: string;
  map?: unknown;
  preliminaryFileName?: string;
  sourcemapFileName?: string | null;
  facadeModuleId?: string | null;
  isDynamicEntry?: boolean;
  isEntry?: boolean;
  moduleIds?: string[];
  exports?: string[];
  implicitlyLoadedBefore?: string[];
  importedBindings?: Record<string, string[]>;
  imports?: string[];
  referencedFiles?: string[];
  viteMetadata?: ViteChunkMetadata;
};

export type OutputAssetLike = {
  type: 'asset';
  fileName: string;
  name?: string;
  source?: string | Uint8Array;
};

export type OutputBundleItem = OutputAssetLike | OutputChunkWithViteMetadata;

export const ASSET_TYPES = ['js', 'css'] as const;
export const LOAD_TIMINGS = ['sync', 'async'] as const;
export const JS_EXTENSIONS = ['.ts', '.tsx', '.jsx', '.mjs', '.cjs'] as const;

/** A module path without its JS extension, so `./src/App` matches `/root/src/App.tsx`. */
export const stripKnownJsExtension = (file: string) => {
  const ext = path.extname(file);
  return JS_EXTENSIONS.includes(ext as (typeof JS_EXTENSIONS)[number])
    ? path.join(path.dirname(file), path.basename(file, ext))
    : file;
};

export type AssetType = (typeof ASSET_TYPES)[number];
export type AssetMap = {
  sync: string[];
  async: string[];
};

export type PreloadMap = Record<
  string,
  {
    [K in (typeof ASSET_TYPES)[number]]: AssetMap;
  }
>;

/**
 * Creates an empty asset map structure for tracking JS and CSS assets
 * @returns Initialized asset map with sync/async arrays for JS and CSS
 */
export const createEmptyAssetMap = (): { js: AssetMap; css: AssetMap } => ({
  js: { sync: [], async: [] },
  css: { sync: [], async: [] },
});

/**
 * Tracks an asset in the preload map with deduplication
 * @param map - The preload map to update
 * @param key - The module key to track under
 * @param fileName - The asset filename to track
 * @param isAsync - Whether the asset is loaded async
 * @param type - The asset type ('js' or 'css')
 */
export const trackAsset = (
  map: PreloadMap,
  key: string,
  fileName: string,
  isAsync: boolean,
  type: AssetType
) => {
  if (!map[key]) {
    map[key] = createEmptyAssetMap();
  }
  const target = isAsync ? map[key][type].async : map[key][type].sync;
  if (!target.includes(fileName)) {
    target.push(fileName);
  }
};

/**
 * Checks if a file is a CSS file by extension
 * @param fileName - The filename to check
 * @returns True if file has a CSS extension (.css, .scss, .less)
 */
export const isCSSFile = (fileName: string): boolean => {
  return fileName.endsWith('.css') || fileName.endsWith('.scss') || fileName.endsWith('.less');
};

/**
 * Collects all CSS assets from the bundle
 * @param bundle - The Rollup output bundle
 * @returns Set of CSS asset filenames
 */
export const collectCssAssets = (bundle: Record<string, OutputBundleItem>): Set<string> => {
  const cssAssets = new Set<string>();
  for (const [fileName, fileData] of Object.entries(bundle)) {
    if (fileData.type === 'asset' && isCSSFile(fileName)) {
      cssAssets.add(fileName);
    }
  }
  // CSS imported with `?url` is an asset the importing module loads itself.
  for (const fileData of Object.values(bundle)) {
    if (fileData.type !== 'chunk') continue;
    for (const asset of fileData.viteMetadata?.importedAssets ?? []) cssAssets.delete(asset);
  }
  return cssAssets;
};

/**
 * Checks if a chunk contains CSS modules (e.g. .css, .vanilla.css, .scss, .less)
 * by scanning its module list
 */
const chunkContainsCssModules = (modules: Record<string, unknown>): boolean => {
  for (const modulePath of Object.keys(modules)) {
    if (isCSSFile(modulePath)) {
      return true;
    }
  }
  return false;
};

type ChunkAssetAnalysis = {
  importedCss: string[];
  containsCssModules: boolean;
  dynamicAssets: Array<{ fileName: string; type: AssetType }>;
};

export const collectStaticChunks = (
  bundle: Record<string, OutputBundleItem>,
  roots: string[]
): OutputChunkWithViteMetadata[] => {
  const chunks: OutputChunkWithViteMetadata[] = [];
  const visited = new Set<string>();
  const queue = [...roots];

  for (let queueIndex = 0; queueIndex < queue.length; queueIndex++) {
    const fileName = queue[queueIndex];
    if (visited.has(fileName)) continue;
    visited.add(fileName);

    const chunk = bundle[fileName];
    if (!chunk || chunk.type !== 'chunk') continue;
    chunks.push(chunk);
    queue.push(...(chunk.imports ?? []));
  }

  return chunks;
};

/**
 * Analyzes assets associated with a chunk without mutating the output map.
 * Dynamic imports are collected transitively (a lazy route nested behind another
 * lazy route is still reachable), following both static and dynamic edges.
 * The traversal is cycle-safe and ignores missing bundle entries.
 */
const analyzeChunkAssets = (
  bundle: Record<string, OutputBundleItem>,
  fileName: string,
  chunk: OutputChunkWithViteMetadata
): ChunkAssetAnalysis => {
  const dynamicAssets: ChunkAssetAnalysis['dynamicAssets'] = [];
  const visited = new Set<string>([fileName]);
  const queue = [fileName];
  const enqueue = (imported: string) => {
    if (visited.has(imported)) return;
    visited.add(imported);
    queue.push(imported);
  };

  for (let queueIndex = 0; queueIndex < queue.length; queueIndex++) {
    const currentChunk = bundle[queue[queueIndex]];
    if (!currentChunk || currentChunk.type !== 'chunk') continue;
    for (const imported of currentChunk.imports ?? []) enqueue(imported);
    for (const dynamicImport of currentChunk.dynamicImports ?? []) {
      if (!bundle[dynamicImport]) continue;
      dynamicAssets.push({
        fileName: dynamicImport,
        type: isCSSFile(dynamicImport) ? 'css' : 'js',
      });
      enqueue(dynamicImport);
    }
  }

  return {
    importedCss: Array.from(chunk.viteMetadata?.importedCss ?? []),
    containsCssModules: chunkContainsCssModules(chunk.modules),
    dynamicAssets,
  };
};

/** Matches a module path to the expose import it resolves from; the first of two equal paths wins. */
export const createExposeMatcher = (exposeImports: string[], root: string) => {
  const importByPath = new Map<string, string>();
  for (const exposeImport of exposeImports) {
    const exposePath = path.resolve(root, exposeImport);
    if (!importByPath.has(exposePath)) importByPath.set(exposePath, exposeImport);
  }
  return (modulePath: string) => importByPath.get(modulePath);
};

/**
 * Serializes the expose -> CSS map as a JavaScript expression. Under `bundleAllCSS`
 * every list ends with the same files, so they are written once: repeating them grows
 * the remote entry with the square of the number of exposes.
 */
export const serializeCssMap = (
  cssByExpose: Record<string, string[]>,
  commonCss: string[]
): string => {
  const literal = JSON.stringify(cssByExpose);
  if (commonCss.length === 0) return literal;

  const entries = Object.entries(cssByExpose).map(([expose, css]) => {
    const own = css.slice(0, Math.max(0, css.length - commonCss.length));
    // Files an expose lists first can be common ones too, so its own part may be longer.
    for (let length = own.length; length <= css.length; length++) {
      const candidate = css.slice(0, length);
      const expanded = [...new Set([...candidate, ...commonCss])];
      if (expanded.length === css.length && expanded.every((file, index) => file === css[index])) {
        return `${JSON.stringify(expose)}:withCommon(${candidate.map((file) => JSON.stringify(file)).join()})`;
      }
    }
    return `${JSON.stringify(expose)}:${JSON.stringify(css)}`;
  });
  const shared =
    `((common)=>{const withCommon=(...own)=>[...new Set([...own,...common])];` +
    `return{${entries.join()}}})(${JSON.stringify(commonCss)})`;
  // Compression removes most of a short repetition, so a small map stays a plain literal.
  return shared.length + 1024 < literal.length ? shared : literal;
};

/**
 * Processes module assets and tracks them in the files map
 * @param bundle - The Rollup output bundle
 * @param filesMap - The preload map to populate
 * @param moduleMatcher - Function that matches module paths to keys
 */
export const processModuleAssets = (
  bundle: Record<string, OutputBundleItem>,
  filesMap: PreloadMap,
  moduleMatcher: (modulePath: string) => string | undefined,
  options: { root?: string; stripKnownJsExtensions?: boolean } = {}
) => {
  // Pre-collect all CSS assets in the bundle for fallback matching
  const bundleCssAssets = collectCssAssets(bundle);
  // Memoize per starting chunk within one invocation. Multiple matched modules
  // in the same chunk otherwise repeat an identical static-graph walk.
  const chunkAnalysisCache = new Map<string, ChunkAssetAnalysis>();

  for (const [fileName, fileData] of Object.entries(bundle)) {
    if (fileData.type !== 'chunk') continue;

    if (!fileData.modules) continue;

    for (const modulePath of Object.keys(fileData.modules)) {
      const comparableModulePath = options.root
        ? path.resolve(options.root, modulePath)
        : modulePath;
      const comparableModulePaths = [comparableModulePath];
      if (options.stripKnownJsExtensions) {
        const stripped = stripKnownJsExtension(comparableModulePath);
        if (stripped !== comparableModulePath) comparableModulePaths.push(stripped);
      }

      const matchKey = comparableModulePaths.map(moduleMatcher).find(Boolean);
      if (!matchKey) continue;

      let analysis = chunkAnalysisCache.get(fileName);
      if (!analysis) {
        analysis = analyzeChunkAssets(bundle, fileName, fileData);
        chunkAnalysisCache.set(fileName, analysis);
      }

      // Track main JS chunk
      trackAsset(filesMap, matchKey, fileName, false, 'js');

      // Track CSS extracted by Vite's CSS pipeline (e.g. vanilla-extract, CSS modules).
      // Vite stores statically imported CSS on chunk.viteMetadata.importedCss
      let foundCssViaMetadata = false;
      for (const cssFile of analysis.importedCss) {
        trackAsset(filesMap, matchKey, cssFile, false, 'css');
        foundCssViaMetadata = true;
      }

      // Fallback: In Vite environment builds, viteMetadata.importedCss may not be
      // populated even when the chunk contains CSS modules (e.g. vanilla-extract
      // .vanilla.css virtual modules). In this case, detect CSS modules in the
      // chunk's module list and associate corresponding CSS assets from the bundle.
      if (!foundCssViaMetadata && analysis.containsCssModules) {
        for (const cssAsset of Array.from(bundleCssAssets)) {
          trackAsset(filesMap, matchKey, cssAsset, false, 'css');
        }
      }

      for (const asset of analysis.dynamicAssets) {
        trackAsset(filesMap, matchKey, asset.fileName, true, asset.type);
      }
    }
  }
};

/**
 * Adds global CSS assets to all module exports
 * @param filesMap - The preload map to update
 * @param cssAssets - Set of CSS asset filenames to add
 */
export const addCssAssetsToAllExports = (filesMap: PreloadMap, cssAssets: Set<string>) => {
  Object.keys(filesMap).forEach((key) => {
    cssAssets.forEach((cssAsset) => {
      trackAsset(filesMap, key, cssAsset, false, 'css');
    });
  });
};

/**
 * Deduplicates assets in the files map
 * @param filesMap - The preload map to deduplicate
 * @returns New deduplicated preload map
 */
export const deduplicateAssets = (filesMap: PreloadMap): PreloadMap => {
  const result: PreloadMap = {};
  for (const [key, assetMaps] of Object.entries(filesMap)) {
    result[key] = createEmptyAssetMap();
    for (const type of ASSET_TYPES) {
      for (const timing of LOAD_TIMINGS) {
        result[key][type][timing] = Array.from(new Set(assetMaps[type][timing]));
      }
    }
  }
  return result;
};

/**
 * Builds a mapping between module files and their share keys
 * @param shareKeys - Set of share keys to map
 * @param resolveFn - Function to resolve module paths
 * @returns Map of file paths to their corresponding share keys
 */
export const buildFileToShareKeyMap = async (
  shareKeys: Set<string>,
  resolveFn: (id: string) => Promise<{ id: string } | null>,
  options: NormalizedModuleFederationOptions
): Promise<Map<string, string>> => {
  const fileToShareKey = new Map<string, string>();

  const resolutions = await Promise.all(
    Array.from(shareKeys).map((shareKey) =>
      resolveFn(getPreBuildLibImportId(shareKey, options))
        .then((resolution) => ({
          shareKey,
          file: resolution?.id?.split('?')[0],
        }))
        .catch(() => null)
    )
  );

  for (const resolution of resolutions) {
    if (resolution?.file) {
      fileToShareKey.set(resolution.file, resolution.shareKey);
    }
  }

  return fileToShareKey;
};
