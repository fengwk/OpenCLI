import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveBrowserVerifyInvocation } from './commands/adapter.js';
import { discoverDynamicPlugins, extractDynamicPluginPaths } from './discovery.js';
import { PluginError } from './errors.js';
import { buildHostOpencliExportsMap } from './plugin-runtime.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runOpencliJson(args: string[], extraEnv: Record<string, string> = {}): any {
  const invocation = resolveBrowserVerifyInvocation();
  const stdout = execFileSync(invocation.binary, [...invocation.args, ...args], {
    cwd: invocation.cwd,
    encoding: 'utf-8',
    env: { ...process.env, OPENCLI_DISABLE_UPDATE_CHECK: '1', ...extraEnv },
    ...(invocation.shell ? { shell: true } : {}),
  });
  return JSON.parse(stdout);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try { fs.chmodSync(dir, 0o755); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('extractDynamicPluginPaths', () => {
  it('collects OPENCLI_PLUGINS followed by repeatable root --plugin flags', () => {
    const envVal = ['/env/one', '', ' /env/two '].join(path.delimiter);
    const paths = extractDynamicPluginPaths(
      ['--profile', 'work', '--plugin', './cli-one', '--plugin=/cli/two', 'my-site', 'run', '--plugin', './ignored-sub-arg'],
      envVal,
    );
    expect(paths).toEqual(['/env/one', '/env/two', './cli-one', '/cli/two']);
  });

  it('stops scanning at -- or the first subcommand', () => {
    expect(extractDynamicPluginPaths(['list', '--plugin', './not-root'], '')).toEqual([]);
    expect(extractDynamicPluginPaths(['--', '--plugin', './after-dash'], '')).toEqual([]);
  });
});

describe('buildHostOpencliExportsMap', () => {
  it('maps @jackwener/opencli public subpaths to existing host files', () => {
    const map = buildHostOpencliExportsMap();
    expect(map.get('@jackwener/opencli/registry')).toMatch(/registry-api\.(?:js|ts)$/);
    expect(map.get('@jackwener/opencli/errors')).toMatch(/errors\.(?:js|ts)$/);
    expect(fs.existsSync(map.get('@jackwener/opencli/registry')!)).toBe(true);
  });
});

describe('discoverDynamicPlugins validation', () => {
  it('fails fast with PluginError for missing paths or raw .ts files', async () => {
    const dir = makeTempDir('opencli-dyn-err-');
    const tsFile = path.join(dir, 'raw.ts');
    fs.writeFileSync(tsFile, 'export const x: number = 1;\n');

    await expect(discoverDynamicPlugins([path.join(dir, 'does-not-exist')])).rejects.toThrow(PluginError);
    await expect(discoverDynamicPlugins([tsFile])).rejects.toThrow(PluginError);
  });
});

describe('dynamic plugin CLI integration', () => {
  it('loads a read-only plugin dir without writing node_modules and resolves ESM + createRequire', () => {
    const pluginDir = makeTempDir('opencli-dyn-ro-');
    fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ type: 'module' }));
    fs.writeFileSync(
      path.join(pluginDir, 'ping.js'),
      [
        "import { createRequire } from 'node:module';",
        "import { cli, Strategy } from '@jackwener/opencli/registry';",
        'const req = createRequire(import.meta.url);',
        "const resolved = req.resolve('@jackwener/opencli/registry');",
        'cli({',
        "  site: 'dynro',",
        "  name: 'ping',",
        "  description: 'Read-only dynamic ping',",
        "  access: 'read',",
        '  strategy: Strategy.PUBLIC,',
        '  browser: false,',
        '  func: async () => ({ ok: true, resolved }),',
        '});',
      ].join('\n'),
    );
    if (process.platform !== 'win32') {
      fs.chmodSync(pluginDir, 0o555);
    }

    const res = runOpencliJson(['--plugin', pluginDir, 'dynro', 'ping', '-f', 'json']);
    expect(res.ok).toBe(true);
    expect(res.data.ok).toBe(true);
    expect(res.data.resolved).toContain('registry-api');
    expect(fs.existsSync(path.join(pluginDir, 'node_modules'))).toBe(false);
  });

  it('loads a single .mjs file directly without a package.json', () => {
    const dir = makeTempDir('opencli-dyn-file-');
    const file = path.join(dir, 'hello.mjs');
    fs.writeFileSync(
      file,
      [
        "import { cli, Strategy } from '@jackwener/opencli/registry';",
        "cli({ site: 'dynfile', name: 'hello', description: 'Single file cmd', access: 'read', strategy: Strategy.PUBLIC, browser: false, func: async () => ({ hi: 1 }) });",
      ].join('\n'),
    );

    const res = runOpencliJson(['--plugin', file, 'dynfile', 'hello', '-f', 'json']);
    expect(res).toEqual({ ok: true, data: { hi: 1 } });
  });

  it('loads a collection dir (<skill-dir>/plugins/<site>/), ignores hidden/deep dirs, and supports OPENCLI_PLUGINS + adapter check/test', () => {
    const coll = makeTempDir('opencli-dyn-coll-');
    const siteA = path.join(coll, 'dyna');
    const siteB = path.join(coll, 'dynb');
    const ignored = path.join(coll, '.hidden');
    const nestedOnly = path.join(coll, 'docs', 'nested');
    fs.mkdirSync(siteA, { recursive: true });
    fs.mkdirSync(siteB, { recursive: true });
    fs.mkdirSync(ignored, { recursive: true });
    fs.mkdirSync(nestedOnly, { recursive: true });

    fs.writeFileSync(path.join(siteA, 'package.json'), JSON.stringify({ type: 'module' }));
    fs.writeFileSync(
      path.join(siteA, 'greet.js'),
      [
        "import { cli, Strategy } from '@jackwener/opencli/registry';",
        'cli({',
        "  site: 'dyna',",
        "  name: 'greet',",
        "  description: 'Dynamic collection greeting',",
        "  access: 'read',",
        '  strategy: Strategy.PUBLIC,',
        '  browser: false,',
        "  args: [{ name: 'who', positional: true, required: true }],",
        "  func: async (args) => [{ message: `hello ${args.who}` }],",
        '});',
      ].join('\n'),
    );

    for (const [dir, site] of [[siteB, 'dynb'], [ignored, 'dynhidden'], [nestedOnly, 'dynnested']] as const) {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
      fs.writeFileSync(
        path.join(dir, 'run.js'),
        `import { cli, Strategy } from '@jackwener/opencli/registry';\ncli({ site: '${site}', name: 'run', description: 'ok', access: 'read', strategy: Strategy.PUBLIC, browser: false, func: async () => ({ site: '${site}' }) });\n`,
      );
    }

    // 1. Direct execution via --plugin pointing at collection dir
    expect(runOpencliJson(['--plugin', coll, 'dyna', 'greet', 'world', '-f', 'json']))
      .toEqual({ ok: true, data: [{ message: 'hello world' }] });

    // 2. Execution via OPENCLI_PLUGINS env var
    expect(runOpencliJson(['dynb', 'run', '-f', 'json'], { OPENCLI_PLUGINS: coll }))
      .toEqual({ ok: true, data: { site: 'dynb' } });

    // 3. list --manifest exposes dyna/dynb and excludes hidden/deeply-nested dirs
    const manifestRes = runOpencliJson(['--plugin', coll, 'list', '--manifest', '-f', 'json']);
    const fullNames = manifestRes.data.map((entry: any) => `${entry.site}/${entry.name}`);
    expect(fullNames).toContain('dyna/greet');
    expect(fullNames).toContain('dynb/run');
    expect(fullNames).not.toContain('dynhidden/run');
    expect(fullNames).not.toContain('dynnested/run');

    // 4. adapter check & adapter test propagate --plugin cleanly
    const checkRes = runOpencliJson(['--plugin', coll, 'adapter', 'check', 'dyna/greet']);
    expect(checkRes.ok).toBe(true);
    expect(checkRes.data.ok).toBe(true);

    const testRes = runOpencliJson(['--plugin', coll, 'adapter', 'test', 'dyna/greet', '--args', '["tester"]', '--no-fixture']);
    expect(testRes.ok).toBe(true);
    expect(testRes.data.result).toEqual([{ message: 'hello tester' }]);

    // 5. Zero disk pollution inside collection
    expect(fs.existsSync(path.join(siteA, 'node_modules'))).toBe(false);
    expect(fs.existsSync(path.join(siteB, 'node_modules'))).toBe(false);
  });

  it('loads enabled sub-plugins from a monorepo opencli-plugin.json and skips disabled or incompatible ones', () => {
    const mono = makeTempDir('opencli-dyn-mono-');
    const enabledDir = path.join(mono, 'packages', 'dynmono-on');
    const disabledDir = path.join(mono, 'packages', 'dynmono-off');
    const incompatDir = path.join(mono, 'packages', 'dynmono-future');
    fs.mkdirSync(enabledDir, { recursive: true });
    fs.mkdirSync(disabledDir, { recursive: true });
    fs.mkdirSync(incompatDir, { recursive: true });

    fs.writeFileSync(
      path.join(mono, 'opencli-plugin.json'),
      JSON.stringify({
        name: 'test-mono',
        version: '1.0.0',
        plugins: {
          'dynmono-on': { path: 'packages/dynmono-on' },
          'dynmono-off': { path: 'packages/dynmono-off', disabled: true },
          'dynmono-future': { path: 'packages/dynmono-future', opencli: '>=99.0.0' },
        },
      }),
    );

    for (const [dir, site] of [
      [enabledDir, 'dynmono-on'],
      [disabledDir, 'dynmono-off'],
      [incompatDir, 'dynmono-future'],
    ] as const) {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
      fs.writeFileSync(
        path.join(dir, 'echo.js'),
        `import { cli, Strategy } from '@jackwener/opencli/registry';\ncli({ site: '${site}', name: 'echo', description: 'mono echo', access: 'read', strategy: Strategy.PUBLIC, browser: false, func: async () => ({ site: '${site}' }) });\n`,
      );
    }

    const res = runOpencliJson(['--plugin', mono, 'dynmono-on', 'echo', '-f', 'json']);
    expect(res).toEqual({ ok: true, data: { site: 'dynmono-on' } });

    const manifestRes = runOpencliJson(['--plugin', mono, 'list', '--manifest', '-f', 'json']);
    const fullNames = manifestRes.data.map((entry: any) => `${entry.site}/${entry.name}`);
    expect(fullNames).toContain('dynmono-on/echo');
    expect(fullNames).not.toContain('dynmono-off/echo');
    expect(fullNames).not.toContain('dynmono-future/echo');
  });
});
