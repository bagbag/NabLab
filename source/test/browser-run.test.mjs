import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
