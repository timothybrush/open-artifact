/**
 * Finding Orca's command line and opening a page with it (src/cli.mjs), and which agents the plugin takes
 * (src/agents.mjs).
 */
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { harnessOf, isLocalWorkspace, ownWakeLine, workspaceHost, DEFAULT_WAKE_LINE } from '../src/agents.mjs';
import { cliCandidates, findCli, mainStates, openTab, parseEnvelope, runCli, samePage, workspaceSelectors } from '../src/cli.mjs';

describe('the command line', () => {
  it('looks at the setting, PATH, the app it runs in, then the usual places', () => {
    const list = cliCandidates({
      setting: '/opt/orca/bin/orca',
      env: { PATH: '/usr/bin:/opt/bin' },
      platform: 'darwin',
      execPath: '/Applications/Orca Beta.app/Contents/MacOS/Orca Beta',
      resourcesPath: '/Applications/Orca Beta.app/Contents/Resources',
      home: '/Users/me',
    });
    assert.deepEqual(list.slice(0, 4), ['/opt/orca/bin/orca', '/usr/bin/orca', '/opt/bin/orca', '/Applications/Orca Beta.app/Contents/Resources/bin/orca']);
    assert.ok(list.includes('/Applications/Orca.app/Contents/Resources/bin/orca'));
    assert.ok(list.includes('/Users/me/.local/bin/orca'));
    assert.equal(new Set(list).size, list.length);
  });

  it('Linux also knows orca-ide; Windows orca.exe', () => {
    assert.ok(cliCandidates({ env: { PATH: '/usr/bin' }, platform: 'linux', execPath: '/opt/Orca/orca', home: '/h' }).includes('/usr/bin/orca-ide'));
    const win = cliCandidates({ env: { PATH: 'C:\\bin;D:\\tools', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, platform: 'win32', execPath: 'C:\\Orca\\Orca.exe', resourcesPath: 'C:\\Orca\\resources', home: 'C:\\Users\\me' });
    assert.deepEqual(win, ['C:\\bin\\orca.exe', 'D:\\tools\\orca.exe', 'C:\\Orca\\resources\\bin\\orca.exe', 'C:\\Users\\me\\AppData\\Local\\Programs\\Orca\\resources\\bin\\orca.exe']);
  });

  it('answers the first that exists', () => {
    const exists = (path) => path === '/usr/local/bin/orca';
    assert.equal(findCli({ env: { PATH: '/nowhere' }, platform: 'darwin', execPath: '/usr/bin/node', home: '/h', exists }), '/usr/local/bin/orca');
    assert.equal(findCli({ env: { PATH: '' }, platform: 'darwin', execPath: '/usr/bin/node', home: '/h', exists: () => false }), null);
  });

  it('reads the JSON envelope, from a failing run too', async (t) => {
    assert.deepEqual(parseEnvelope('{"ok":true,"result":{"a":1}}'), { ok: true, result: { a: 1 } });
    assert.equal(parseEnvelope('Created tab page-1'), null);
    if (process.platform === 'win32') return t.skip('a shell script stands in for the command line');
    const dir = mkdtempSync(join(tmpdir(), 'orca-cli-'));
    try {
      const bin = join(dir, 'orca');
      writeFileSync(bin, '#!/bin/sh\necho \'{"ok":false,"error":{"code":"not_found","message":"no worktree"}}\'\nexit 1\n');
      chmodSync(bin, 0o755);
      assert.deepEqual(await runCli(bin, ['tab', 'list', '--json']), { ok: false, error: { code: 'not_found', message: 'no worktree' } });
      assert.equal((await runCli(join(dir, 'missing'), [])).ok, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('knows the same page by its daemon and artifact id', () => {
    assert.equal(samePage('http://127.0.0.1:7777/a/a1?view=x', 'http://127.0.0.1:7777/a/a1'), true);
    assert.equal(samePage('http://127.0.0.1:7778/a/a1', 'http://127.0.0.1:7777/a/a1'), false);
    assert.equal(samePage('http://127.0.0.1:7777/a/a2', 'http://127.0.0.1:7777/a/a1'), false);
    assert.equal(samePage('about:blank', 'http://127.0.0.1:7777/a/a1'), false);
  });

  it('opens without --focus on an Orca that does not know it', async () => {
    const runs = [];
    const run = async (args) => {
      runs.push(args);
      if (args[1] === 'list') return { ok: false, error: { code: 'unavailable', message: 'no browser' } };
      if (args.includes('--focus')) return { ok: false, error: { code: 'invalid_argument', message: 'Unknown flag --focus' } };
      return { ok: true, result: { browserPageId: 'p1' } };
    };
    assert.equal(await openTab(run, { url: 'http://127.0.0.1:7777/a/a1' }), true);
    assert.deepEqual(runs.at(-1), ['tab', 'create', '--url', 'http://127.0.0.1:7777/a/a1', '--json']);
  });
});

describe('the workspace a page opens in', () => {
  const url = 'http://127.0.0.1:7777/a/a1';
  const ID = '27a07bc7::D:\\Files\\test';
  /** An Orca with these workspaces on one folder; `path:` names none of them alone. */
  const orca = (ids, { code = 'selector_ambiguous' } = {}) => {
    const runs = [];
    return {
      runs,
      run: async (args) => {
        runs.push(args);
        const selector = args[args.indexOf('--worktree') + 1];
        if (!ids.includes(selector)) return { ok: false, error: { code: selector.startsWith('path:') ? code : 'selector_not_found', message: 'no' } };
        return { ok: true, result: args[1] === 'list' ? { tabs: [] } : { browserPageId: 'p1' } };
      },
    };
  };
  const named = (runs) => runs.map((args) => [args[1], args[args.indexOf('--worktree') + 1]]);

  it('is named by its id, as Orca itself names it, then by its folder', () => {
    assert.deepEqual(workspaceSelectors({ id: ID, path: 'D:\\Files\\test' }), [`id:${ID}`, 'path:D:\\Files\\test']);
    assert.deepEqual(workspaceSelectors({ id: `identity:wt2:local:${ID}`, path: '/repo' }), [`identity:wt2:local:${ID}`, 'path:/repo']);
    assert.deepEqual(workspaceSelectors({ id: 'folder:61d6', path: null }), ['id:folder:61d6']);
    assert.deepEqual([workspaceSelectors({ path: '/repo' }), workspaceSelectors(null)], [['path:/repo'], []]);
  });

  it('one folder with several workspaces: the page opens in the one that was meant', async () => {
    const several = orca([`id:${ID}`, `id:${ID}::workspace:dd93`]);
    assert.equal(await openTab(several.run, { url, workspace: { id: `${ID}::workspace:dd93`, path: 'D:\\Files\\test' } }), true);
    assert.deepEqual(named(several.runs), [['list', `id:${ID}::workspace:dd93`], ['create', `id:${ID}::workspace:dd93`]]);
  });

  it('an id Orca does not know goes by the folder; with neither, nothing opens and nothing opens elsewhere', async () => {
    const older = orca(['path:/repo']);
    assert.equal(await openTab(older.run, { url, workspace: { id: 'identity:wt2:local:w1', path: '/repo' } }), true);
    assert.deepEqual(named(older.runs), [['list', 'identity:wt2:local:w1'], ['list', 'path:/repo'], ['create', 'path:/repo']]);
    const none = orca([]);
    assert.equal(await openTab(none.run, { url, workspace: { id: ID, path: '/repo' } }), false);
    assert.deepEqual(named(none.runs), [['list', `id:${ID}`], ['list', 'path:/repo']]);
  });
});

describe("what an agent's own turn is at", () => {
  it('comes from worktree ps, by terminal; an Orca that does not say gives nothing', async () => {
    const agents = [{ address: 't1', state: 'working', workingMode: 'monitoring', mainAgent: { state: 'done', stateStartedAt: 1 } }, { address: 't2', state: 'working', mainAgent: { state: 'working', stateStartedAt: 1 } }, { address: 't3', state: 'working' }, { address: null, state: 'done', mainAgent: null }];
    const runs = [];
    const states = await mainStates(async (args) => (runs.push(args), { ok: true, result: { worktrees: [{ agents }, {}] } }));
    assert.deepEqual([[...states], runs], [[['t1', 'done'], ['t2', 'working']], [['worktree', 'ps', '--json', '--limit', '10000']]]);
    assert.equal((await mainStates(async () => ({ ok: false, error: { code: 'unavailable' } }))).size, 0);
  });
});

describe('a page opened at an exact address', () => {
  const url = 'http://127.0.0.1:7777/a/a1';
  const runner = (shown, switches = true) => {
    const runs = [];
    return {
      runs,
      run: async (args) => {
        runs.push(args);
        if (args[1] === 'list') return { ok: true, result: { tabs: [{ browserPageId: 'page-9', url: shown }] } };
        return args[1] === 'switch' && !switches ? { ok: false, error: { code: 'not_found' } } : { ok: true, result: {} };
      },
    };
  };

  it('the tab of that artifact is moved there, unless it is there already', async () => {
    const other = runner(`${url}#slide=3`);
    assert.equal(await openTab(other.run, { url: `${url}?panel=share`, workspace: { id: null, path: '/repo' }, exact: true }), true);
    assert.deepEqual(other.runs.at(-1), ['browser', 'goto', '--url', `${url}?panel=share`, '--worktree', 'path:/repo', '--json']);
    const there = runner(`${url}?panel=share`);
    await openTab(there.run, { url: `${url}?panel=share`, exact: true });
    assert.deepEqual(there.runs.map((args) => args[1]), ['list', 'switch']);
  });

  it('a tab that went away meanwhile: a new one, already at the address', async () => {
    const gone = runner(url, false);
    await openTab(gone.run, { url: `${url}?panel=share`, exact: true });
    assert.deepEqual(gone.runs.map((args) => args[1]), ['list', 'switch', 'create']);
  });
});

describe('the manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'));

  it('the sidebar panel and the page on the left rail have the Open Artifacts icon, as one path Orca draws', () => {
    const svg = readFileSync(new URL('../../dsh/icon.svg', import.meta.url), 'utf8');
    const cards = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]).join('');
    const { panels } = manifest.contributes;
    assert.deepEqual(panels.map((panel) => [panel.id, panel.placement]), [['artifacts', undefined], ['library', 'page']]);
    for (const { icon } of panels) {
      assert.ok(icon.path.startsWith(cards), 'the two cards of the icon');
      // What Orca takes: path data alone, in the default 24 by 24 box.
      assert.match(icon.path, /^M[MLAZmlaz0-9 .-]{1,4095}$/);
      assert.deepEqual(Object.keys(icon), ['path']);
    }
    assert.equal(manifest.engines.orca, '>=1.4.330', 'the first Orca with pages');
  });
});

describe('agents', () => {
  it('maps the agents the setting names; pi, omp, opencode and hermes never', () => {
    assert.equal(harnessOf('claude'), 'claude-code');
    assert.equal(harnessOf('claude-agent-teams'), 'claude-code');
    assert.equal(harnessOf('codex', { agents: 'claude' }), null);
    assert.equal(harnessOf('gemini'), null);
    assert.equal(harnessOf('gemini', { otherAgents: true }), 'orca');
    for (const kind of ['pi', 'omp', 'opencode', 'hermes']) assert.equal(harnessOf(kind, { otherAgents: true }), null);
  });

  it('only local workspaces', () => {
    assert.equal(isLocalWorkspace({ path: '/r', hostId: 'local' }), true);
    assert.equal(isLocalWorkspace({ path: '/r', hostId: null }), true);
    assert.equal(isLocalWorkspace({ path: '/r', hostId: 'ssh:box' }), false);
    assert.equal(isLocalWorkspace({ path: '\\\\wsl.localhost\\Ubuntu\\r', hostId: 'local' }), false);
    assert.equal(isLocalWorkspace({ path: '\\\\WSL$\\Ubuntu\\r', hostId: 'local' }), false);
    assert.equal(isLocalWorkspace({ path: '/home/me/r', hostId: 'runtime:srv' }), false);
    assert.equal(isLocalWorkspace({ path: '', hostId: 'local' }), false);
  });

  it('says where a workspace runs', () => {
    assert.equal(workspaceHost({ path: '/r', hostId: 'local' }), 'local');
    assert.equal(workspaceHost({ path: '/r', hostId: null }), 'local');
    assert.equal(workspaceHost({ path: '/r' }), 'local');
    assert.equal(workspaceHost({ path: '/r', hostId: 'ssh:box' }), 'ssh');
    assert.equal(workspaceHost({ path: '/home/me/r', hostId: 'runtime:srv' }), 'runtime');
    assert.equal(workspaceHost({ path: '/r', hostId: 'elsewhere:x' }), 'runtime', 'another host Orca reaches is not this computer');
    assert.equal(workspaceHost({ path: '\\\\wsl.localhost\\Ubuntu\\r', hostId: 'local' }), 'wsl');
    assert.equal(workspaceHost({ path: '\\\\WSL$\\Ubuntu\\r', hostId: null }), 'wsl');
    assert.equal(workspaceHost({ path: '//wsl.localhost/Ubuntu/r', hostId: 'local' }), 'wsl');
    assert.equal(workspaceHost(null), null);
  });

  it('the wake line is said to the daemon only when the person changed it', () => {
    for (const same of [undefined, '', '  ', DEFAULT_WAKE_LINE, ` ${DEFAULT_WAKE_LINE} `]) assert.equal(ownWakeLine(same), null);
    assert.equal(ownWakeLine('Handle the artifact messages.'), 'Handle the artifact messages.');
    const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'));
    assert.equal(manifest.contributes.settings.find((item) => item.key === 'wakeLine').default, DEFAULT_WAKE_LINE);
    assert.ok(!manifest.capabilities.some((item) => item.kind === 'terminal:send'), 'the daemon sends it');
  });
});
