import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = fileURLToPath(new URL('../', import.meta.url));
const repoRoot = join(webRoot, '..');
const tempRoot = mkdtempSync(join(tmpdir(), 'donelog-e2e-'));
const binary = join(tempRoot, process.platform === 'win32' ? 'donelog.exe' : 'donelog');
const build = spawnSync('go', ['build', '-o', binary, './cmd/server'], {
  cwd: join(repoRoot, 'server'),
  stdio: 'inherit',
});

if (build.error || build.status !== 0) {
  rmSync(tempRoot, { recursive: true, force: true });
  process.exit(build.status ?? 1);
}

const port = process.env.DONELOG_E2E_API_PORT ?? '2022';
const server = spawn(binary, [], {
  env: {
    ...process.env,
    ADDR: `127.0.0.1:${port}`,
    DONELOG_DB: join(tempRoot, 'donelog.db'),
  },
  stdio: 'inherit',
});

async function stop(code) {
  if (server.exitCode === null) {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
  }
  rmSync(tempRoot, { recursive: true, force: true });
  process.exit(code);
}

process.on('SIGINT', () => void stop(130));
process.on('SIGTERM', () => void stop(143));
server.on('exit', (code) => void stop(code ?? 1));
server.on('error', (error) => {
  console.error(error);
  void stop(1);
});
