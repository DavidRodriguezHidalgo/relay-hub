import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// A `gh` first on PATH that always fails, so no test can reach the real GitHub account.
const dir = mkdtempSync(join(tmpdir(), 'relay-no-gh-'));
const gh = join(dir, 'gh');
writeFileSync(gh, '#!/bin/sh\necho "real gh is blocked in tests" >&2\nexit 1\n');
chmodSync(gh, 0o755);
process.env.PATH = `${dir}${delimiter}${process.env.PATH ?? ''}`;
