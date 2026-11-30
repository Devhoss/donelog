import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const workflowPath = join(repoRoot, '.github/workflows/verify.yml');
const embeddedIndex = '<!doctype html><script type="module" src="/assets/index-embedded.js"></script>\n';
const staleIndex = '<!doctype html><script type="module" src="/assets/index-stale.js"></script>\n';

function smokeCommand() {
  const lines = readFileSync(workflowPath, 'utf8').split(/\r?\n/);
  const step = lines.findIndex((line) => line === '      - name: Smoke health endpoint and served bundle');
  assert.notEqual(step, -1, 'container smoke step is missing');
  const run = lines.findIndex((line, index) => index > step && line === '        run: |');
  assert.notEqual(run, -1, 'container smoke command is missing');
  const end = lines.findIndex((line, index) => index > run && line.startsWith('      - '));
  return lines
    .slice(run + 1, end === -1 ? undefined : end)
    .map((line) => line.startsWith('          ') ? line.slice(10) : line)
    .join('\n');
}

async function runSmoke(servedIndex, hostIndex) {
  const cwd = await mkdtemp(join(tmpdir(), 'donelog-container-smoke-'));
  const bin = join(cwd, 'bin');
  const fixture = join(cwd, 'embedded-index.html');
  const dockerSource = `#!/bin/sh
case "$1" in
  create)
    test "$2" = builder-image-id || exit 1
    printf '%s\\n' asset-container-id
    ;;
  cp)
    test "$2" = asset-container-id:/src/internal/api/web-dist/index.html || exit 1
    cp "$DONELOG_TEST_INDEX" "$3"
    ;;
  run|rm|logs) ;;
  *) exit 1 ;;
esac
`;
  const server = createServer((request, response) => {
    if (request.url === '/api/healthz') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{"status":"ok"}');
      return;
    }
    if (request.url === '/api/signup' && request.method === 'POST') {
      response.writeHead(201, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'donelog_session=smoke; Path=/; SameSite=Lax',
      });
      response.end('{"user":{"id":1}}');
      return;
    }
    if (request.url === '/api/me/timezone' && request.method === 'PUT') {
      if (request.headers['x-donelog-account-id'] !== '1') {
        response.writeHead(401, { 'Content-Type': 'application/json' });
        response.end('{"error":"unauthorized"}');
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{"user":{"id":1,"timezone":"America/New_York"}}');
      return;
    }
    if (request.url === '/api/me' && request.method === 'GET') {
      if (request.headers['x-donelog-account-id'] !== '1') {
        response.writeHead(401, { 'Content-Type': 'application/json' });
        response.end('{"error":"unauthorized"}');
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{"user":{"id":1,"timezone":"America/New_York"}}');
      return;
    }
    if (request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(servedIndex);
      return;
    }
    response.writeHead(404);
    response.end();
  });

  try {
    await mkdir(bin);
    const docker = join(bin, 'docker');
    await writeFile(docker, dockerSource);
    await chmod(docker, 0o755);
    await writeFile(fixture, embeddedIndex);
    await writeFile(join(cwd, 'image-id'), 'final-image-id\n');
    await writeFile(join(cwd, 'build-image-id'), 'builder-image-id\n');
    if (hostIndex !== undefined) {
      await mkdir(join(cwd, 'web/dist'), { recursive: true });
      await writeFile(join(cwd, 'web/dist/index.html'), hostIndex);
    } else {
      assert.equal(existsSync(join(cwd, 'web/dist/index.html')), false);
    }

    server.listen(18080, '127.0.0.1');
    await once(server, 'listening');
    const child = spawn('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', smokeCommand()], {
      cwd,
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        DONELOG_TEST_INDEX: fixture,
        GITHUB_SHA: 'test-commit',
      },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), 25_000);
    let closed;
    try {
      closed = await once(child, 'close');
    } finally {
      clearTimeout(timer);
    }
    const [code, signal] = closed;
    return { code, signal, stdout, stderr };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(cwd, { recursive: true, force: true });
  }
}

test('container smoke passes in a clean checkout using the image index', { timeout: 30000 }, async () => {
  const result = await runSmoke(embeddedIndex);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /served index matches embedded build image/);
});

test('container smoke ignores stale host web assets', { timeout: 30000 }, async () => {
  const result = await runSmoke(embeddedIndex, staleIndex);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /served index matches embedded build image/);
});

test('container smoke validates a non-UTC IANA timezone', { timeout: 30000 }, async () => {
  const result = await runSmoke(embeddedIndex);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /non-UTC timezone round trip passed/);
});

test('container smoke rejects a served index different from the image index', { timeout: 30000 }, async () => {
  const result = await runSmoke(staleIndex);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /served index does not match embedded build image/);
});
