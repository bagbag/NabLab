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
