/** Plugin runtime paths must resolve package imports against the running host. */

import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import * as moduleMod from 'node:module';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getErrorMessage } from './errors.js';
import { log } from './logger.js';

declare global {
  // eslint-disable-next-line no-var
  var __opencli_host_resolver_root__: string | undefined;
}

type PackageExports = Record<string, string | Record<string, string | undefined>>;

function extractExportTarget(entry: string | Record<string, string | undefined>): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    return entry.import ?? entry.default ?? entry.node;
  }
  return undefined;
}

function resolveExportFilePath(hostRoot: string, relTarget: string): string {
  const abs = path.resolve(hostRoot, relTarget);
  if (fs.existsSync(abs)) return abs;
  // In unbuilt dev/tsx checkouts, fall back from ./dist/src/foo.js → ./src/foo.ts.
  const normalized = relTarget.replace(/^\.\//, '');
  if (normalized.startsWith('dist/src/') && normalized.endsWith('.js')) {
    const tsCandidate = path.resolve(hostRoot, normalized.slice('dist/'.length).replace(/\.js$/, '.ts'));
    if (fs.existsSync(tsCandidate)) return tsCandidate;
  }
  return abs;
}

/** Build a map from `@jackwener/opencli[/subpath]` specifiers to host package file paths. */
export function buildHostOpencliExportsMap(hostRoot: string = resolveHostOpencliRoot()): Map<string, string> {
  const pkgPath = path.join(hostRoot, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
    name?: string;
    exports?: PackageExports;
  };
  const pkgName = pkg.name ?? '@jackwener/opencli';
  const map = new Map<string, string>();
  if (!pkg.exports || typeof pkg.exports !== 'object') return map;

  for (const [subpath, rawTarget] of Object.entries(pkg.exports)) {
    const target = extractExportTarget(rawTarget);
    if (!target) continue;
    const specifier = subpath === '.'
      ? pkgName
      : subpath.startsWith('./')
        ? `${pkgName}/${subpath.slice(2)}`
        : `${pkgName}/${subpath}`;
    map.set(specifier, resolveExportFilePath(hostRoot, target));
  }
  return map;
}

/**
 * Register in-process module resolution hooks so dynamic plugins loaded from
 * arbitrary or read-only directories resolve `@jackwener/opencli/*` against the
 * running host without writing `node_modules/` symlinks into the plugin directory.
 *
 * Covers both ESM `import` (`registerHooks` on Node >= 22.15, `register` on Node >= 20.6)
 * and CJS `require` / `createRequire().resolve` (`Module._resolveFilename`).
 */
export function registerHostOpencliResolver(hostRoot: string = resolveHostOpencliRoot()): boolean {
  const canonicalHost = fs.realpathSync(hostRoot);
  if (globalThis.__opencli_host_resolver_root__ === canonicalHost) return true;

  try {
    const exportsMap = buildHostOpencliExportsMap(hostRoot);
    if (exportsMap.size === 0) return false;

    const urlMap = new Map<string, string>();
    for (const [specifier, filePath] of exportsMap) {
      urlMap.set(specifier, pathToFileURL(filePath).href);
    }

    let esmRegistered = false;
    const modAny = moduleMod as unknown as {
      registerHooks?: (hooks: {
        resolve?: (
          specifier: string,
          context: Record<string, unknown>,
          nextResolve: (specifier: string, context?: Record<string, unknown>) => unknown,
        ) => unknown;
      }) => unknown;
      register?: (specifier: string, options?: Record<string, unknown>) => void;
      Module?: {
        _resolveFilename?: (
          request: string,
          parent: unknown,
          isMain: boolean,
          options?: unknown,
        ) => string;
      };
    };

    if (typeof modAny.registerHooks === 'function') {
      modAny.registerHooks({
        resolve(specifier, context, nextResolve) {
          const url = urlMap.get(specifier);
          if (url) return { shortCircuit: true, url };
          return nextResolve(specifier, context);
        },
      });
      esmRegistered = true;
    } else if (typeof modAny.register === 'function') {
      const hookSrc = [
        'let map = Object.create(null);',
        'export function initialize(data) { map = data?.exports ?? Object.create(null); }',
        'export async function resolve(specifier, context, nextResolve) {',
        '  const url = map[specifier];',
        '  if (url) return { shortCircuit: true, url };',
        '  return nextResolve(specifier, context);',
        '}',
      ].join('\n');
      const dataUrl = `data:text/javascript;base64,${Buffer.from(hookSrc).toString('base64')}`;
      modAny.register(dataUrl, {
        parentURL: import.meta.url,
        data: { exports: Object.fromEntries(urlMap) },
      });
      esmRegistered = true;
    }

    if (modAny.Module && typeof modAny.Module._resolveFilename === 'function') {
      const origResolveFilename = modAny.Module._resolveFilename;
      modAny.Module._resolveFilename = function resolveHostOpencliFilename(
        request: string,
        parent: unknown,
        isMain: boolean,
        options?: unknown,
      ): string {
        const target = exportsMap.get(request);
        if (target) return target;
        return origResolveFilename.call(this, request, parent, isMain, options);
      };
    }

    if (esmRegistered) {
      globalThis.__opencli_host_resolver_root__ = canonicalHost;
      log.debug(`Registered in-process host OpenCLI resolver → ${canonicalHost}`);
    }
    return esmRegistered;
  } catch (err) {
    log.warn(`Failed to register in-process host OpenCLI resolver: ${getErrorMessage(err)}`);
    return false;
  }
}

export function resolveHostOpencliRoot(startFile = fileURLToPath(import.meta.url)): string {
  let dir = path.dirname(startFile);

  while (true) {
    const pkgPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        if (pkg?.name === '@jackwener/opencli') {
          return dir;
        }
      } catch {
        // Keep walking; a malformed package.json should not hide an ancestor package root.
      }
    }

    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  throw new Error(`Could not resolve the host OpenCLI package root from ${startFile}.`);
}

export function linkHostOpencli(pluginDir: string): boolean {
  let stagedLink: string | undefined;
  try {
    const hostRoot = resolveHostOpencliRoot();
    const targetLink = path.join(pluginDir, 'node_modules', '@jackwener', 'opencli');
    const current = fs.lstatSync(targetLink, { throwIfNoEntry: false });
    if (current?.isSymbolicLink()) {
      try {
        if (fs.realpathSync(targetLink) === fs.realpathSync(hostRoot)) return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
    }

    fs.mkdirSync(path.dirname(targetLink), { recursive: true });
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    stagedLink = `${targetLink}.host-${randomUUID()}`;
    fs.symlinkSync(hostRoot, stagedLink, linkType);
    // rename replaces stale or dangling symlinks without an unlink window.
    // A real npm-installed directory needs a one-time migration first.
    if (current?.isDirectory() && !current.isSymbolicLink()) {
      fs.rmSync(targetLink, { recursive: true, force: true });
    }
    try {
      fs.renameSync(stagedLink, targetLink);
    } catch (err) {
      // Another process may have published the same link on platforms that
      // do not allow rename to replace a junction. Never unlink a live link.
      if (fs.realpathSync(targetLink) !== fs.realpathSync(hostRoot)) throw err;
    }
    log.debug(`Linked host opencli into plugin: ${targetLink} → ${hostRoot}`);
    return true;
  } catch (err) {
    log.warn(`Failed to link host opencli into plugin: ${getErrorMessage(err)}`);
    return false;
  } finally {
    if (stagedLink) fs.rmSync(stagedLink, { force: true });
  }
}
