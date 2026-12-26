import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'vite-plus/test';

const runner = fileURLToPath(new URL('../../tooling/browser-run.sh', import.meta.url));

test.each([
  ['inaccessible', 'Operation not permitted', 74, true],
  ['missing', 'No such process', 0, false],
])('browser queue treats an %s holder correctly', (_, failure, status, kept) => {
  const root = mkdtempSync(join(tmpdir(), 'browser-queue-'));
  try {
    const bin = join(root, 'bin'),
      lock = join(root, 'lock'),
      queue = join(root, 'queue'),
      bashEnv = join(root, 'bash-env'),
      launch = join(root, 'launch'),
      holder = '2147483647',
      ticket = join(queue, `0-${holder}`),
      pid = join(lock, 'pid');
    for (const path of [bin, lock, queue]) {
      mkdirSync(path);
    }
    writeFileSync(pid, holder);
    writeFileSync(ticket, 'earlier browser run');
    writeFileSync(join(bin, 'agents'), '#!/bin/bash\nprintf "%s\\n" "$BROWSER_QUEUE_FIXTURE"\n', {
      mode: 0o755,
    });
    writeFileSync(join(bin, 'pnpm'), '#!/bin/bash\ntouch "$BROWSER_QUEUE_FIXTURE/launch"\n', { mode: 0o755 });
    writeFileSync(
      bashEnv,
      `kill() {
  if [ "$2" = "${holder}" ]; then echo "kill: ${failure}" >&2; return 1; fi
  builtin kill "$@"
}
sleep() { exit 74; }
`,
    );

    const result = spawnSync('bash', [runner], {
      env: {
        ...process.env,
        BASH_ENV: bashEnv,
        PATH: bin + delimiter + process.env.PATH,
        FX_BROWSER_RUN_LOCK: lock,
        FX_BROWSER_RUN_QUEUE: queue,
        BROWSER_QUEUE_FIXTURE: root,
      },
      timeout: 3000,
    });
    expect(result.status).toBe(status);
    expect(existsSync(ticket)).toBe(kept);
    expect(existsSync(pid)).toBe(kept);
    expect(existsSync(launch)).toBe(!kept);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a run that prints nothing is stopped, names its unfinished files and frees the queue', () => {
  const root = mkdtempSync(join(tmpdir(), 'browser-silence-'));
  try {
    const bin = join(root, 'bin'),
      lock = join(root, 'lock');
    mkdirSync(bin);
    writeFileSync(join(bin, 'agents'), '#!/bin/bash\nprintf "%s\\n" "$BROWSER_QUEUE_FIXTURE"\n', {
      mode: 0o755,
    });
    writeFileSync(
      join(bin, 'pnpm'),
      `#!/bin/bash
[[ "$*" == *"test run"* ]] || exit 0
echo "[file-start] 2026-01-01T00:00:00.000Z /repo/source/test/browser/done.test.ts"
echo "[file-start] 2026-01-01T00:00:00.000Z /repo/source/test/browser/hung.test.ts"
echo " ✓ |browser (chromium)| test/browser/done.test.ts (2 tests) 5ms"
sleep 60
`,
      { mode: 0o755 },
    );
    const result = spawnSync('bash', [runner], {
      env: {
        ...process.env,
        PATH: bin + delimiter + process.env.PATH,
        FX_BROWSER_RUN_LOCK: lock,
        FX_BROWSER_RUN_QUEUE: join(root, 'queue'),
        FX_BROWSER_RUN_SILENCE: '1',
        BROWSER_QUEUE_FIXTURE: root,
      },
      encoding: 'utf8',
      timeout: 25_000,
    });
    expect(result.status).toBe(143);
    expect(result.stdout.match(/did not finish: .*/g)).toEqual(['did not finish: test/browser/hung.test.ts']);
    expect(existsSync(lock)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

test('two runs of different trees go at once, a waiting tree lets others pass, and one that measures time goes alone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'browser-slots-'));
  try {
    const bin = join(root, 'bin'),
      log = join(root, 'log');
    mkdirSync(bin);
    writeFileSync(join(bin, 'agents'), '#!/bin/bash\nprintf "%s\\n" "$BROWSER_QUEUE_FIXTURE"\n', {
      mode: 0o755,
    });
    // Notes how many runs are going while it runs, and its port.
    writeFileSync(
      join(bin, 'pnpm'),
      `#!/bin/bash
[[ "$*" == *"test run"* ]] || exit 0
name="\${!#}"; touch "$BROWSER_QUEUE_FIXTURE/going-$name"; sleep 11
echo "$name $(ls "$BROWSER_QUEUE_FIXTURE" | grep -c going-) $FX_BROWSER_PORT" >> "$BROWSER_QUEUE_FIXTURE/log"
sleep 1; rm "$BROWSER_QUEUE_FIXTURE/going-$name"
`,
      { mode: 0o755 },
    );
    const start = (name, ...flags) => {
      const tree = join(root, name.split('-')[0], 'tooling');
      mkdirSync(tree, { recursive: true });
      cpSync(runner, join(tree, 'browser-run.sh'));
      const run = spawn('bash', [join(tree, 'browser-run.sh'), ...flags, name], {
        env: {
          ...process.env,
          PATH: bin + delimiter + process.env.PATH,
          FX_BROWSER_RUN_LOCK: join(root, 'lock'),
          FX_BROWSER_RUN_QUEUE: join(root, 'queue'),
          BROWSER_QUEUE_FIXTURE: root,
        },
      });
      let text = '';
      run.stdout.on('data', (data) => (text += data));
      return new Promise((resolve) => {
        run.on('exit', (code) => resolve({ code, warned: text.includes('ran beside other runs') }));
      });
    };
    const later = (seconds) => new Promise((resolve) => setTimeout(resolve, 1000 * seconds));
    const runs = [start('a')];
    await later(1.1);
    runs.push(start('a-again'));
    await later(1.1);
    runs.push(start('b'));
    await later(1.1);
    runs.push(start('timed', '--alone'));
    await later(1.1);
    runs.push(start('after'));
    const ends = await Promise.all(runs),
      rows = readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((row) => row.split(' '));
    expect(ends.map(({ code }) => code)).toEqual([0, 0, 0, 0, 0]);
    const [a, , b, timed, after] = ends.map(({ warned }) => warned);
    expect([a, b, timed, after]).toEqual([true, true, false, false]);
    const going = Object.fromEntries(rows.map(([name, count]) => [name, Number(count)]));
    expect(Math.max(going.a, going.b)).toBe(2);
    expect([going.timed, going.after]).toEqual([1, 1]);
    expect(rows.findIndex(([name]) => name === 'a-again')).toBe(2);
    expect(new Set(rows.slice(0, 2).map(([, , port]) => port)).size).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 90_000);
