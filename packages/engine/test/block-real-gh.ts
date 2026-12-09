import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// A `gh` and an `acli` first on PATH that always fail, so no test can reach the real GitHub or Jira account.
const dir = mkdtempSync(join(tmpdir(), 'relay-no-gh-'));
for (const tool of ['gh', 'acli']) {
  const path = join(dir, tool);
  writeFileSync(path, `#!/bin/sh\necho "real ${tool} is blocked in tests" >&2\nexit 1\n`);
  chmodSync(path, 0o755);
}
process.env.PATH = `${dir}${delimiter}${process.env.PATH ?? ''}`;
