import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const repoRoot = new URL('../../', import.meta.url);

function publishableSources(): Array<{ path: string; source: string }> {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  }).split('\0').filter(Boolean);
  const textFile = /\.(?:css|go|gradle|html|json|md|properties|sql|ts|tsx|txt|xml|ya?ml)$/i;
  return files.filter((path) => textFile.test(path)).map((path) => ({
    path,
    source: readFileSync(new URL(path, repoRoot), 'utf8'),
  }));
}

describe('Release automation configuration', () => {
  it('provides a safe deployment template without real origins or proxy trust', () => {
    const env = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');

    for (const key of ['DONELOG_CORS_ORIGINS', 'DONELOG_TRUSTED_PROXIES', 'TZ', 'VERSION', 'COMMIT', 'BUILD_DATE']) {
      expect(env).toContain(`${key}=`);
    }
    expect(env).toContain('https://donelog.example.com');
    expect(env).toMatch(/^DONELOG_TRUSTED_PROXIES=$/m);
  });

  it('keeps local data credentials and generated platform trees out of the image context', () => {
    const ignore = readFileSync(new URL('../../.dockerignore', import.meta.url), 'utf8');

    for (const pattern of ['.git', '**/node_modules', '**/.env', 'data', 'web/android', 'web/test-results']) {
      expect(ignore.split('\n')).toContain(pattern);
    }
  });

  it('runs dependency browser Android and container gates in CI', () => {
    const workflow = readFileSync(new URL('../../.github/workflows/verify.yml', import.meta.url), 'utf8');

    expect(workflow).toContain('npm audit --audit-level=moderate');
    expect(workflow).toContain('npm run test:e2e');
    expect(workflow).toContain('npx playwright install --with-deps chromium');
    expect(workflow).toContain('./gradlew testDebugUnitTest lintDebug assembleDebug assembleRelease');
    expect(workflow).toContain('docker build');
    expect(workflow).toContain('org.opencontainers.image.revision');
  });
});

describe('Android and native configuration', () => {
  it('excludes app data from cloud backup and device transfer', () => {
    const manifest = read('../android/app/src/main/AndroidManifest.xml');

    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"');
    expect(manifest).toContain('android:dataExtractionRules="@xml/data_extraction_rules"');
    expect(read('../android/app/src/main/res/xml/backup_rules.xml')).toMatch(/<exclude\s+domain="root"\s+path="\."\s*\/>/);
    expect(read('../android/app/src/main/res/xml/data_extraction_rules.xml')).toMatch(/<exclude\s+domain="root"\s+path="\."\s*\/>/);
  });

  it('derives the Android display version from the web release and requires a positive version code', () => {
    const gradle = read('../android/app/build.gradle');
    const pkg = JSON.parse(read('../package.json')) as { version: string };

    expect(gradle).toContain('versionName packageJson.version');
    expect(gradle).toMatch(/versionCode\s+\(?findProperty\('donelogVersionCode'\)\?\.toInteger\(\)\s*\?\:\s*[1-9]\d*\)?/);
    expect(gradle).toContain('if (versionCode < 1)');
    const versionCode = Number(read('../android/gradle.properties').match(/^donelogVersionCode=(\d+)$/m)?.[1]);
    expect(versionCode).toBeGreaterThan(1);
  });

  it('supports complete release signing without embedding credentials', () => {
    const gradle = read('../android/app/build.gradle');

    expect(gradle).toContain("rootProject.file('keystore.properties')");
    for (const key of ['storeFile', 'storePassword', 'keyAlias', 'keyPassword']) {
      expect(gradle).toContain(`'${key}'`);
    }
    expect(gradle).toContain('signingConfig signingConfigs.release');
    expect(gradle).not.toMatch(/storePassword\s*[:=]\s*["'][^"']+/);
    expect(gradle).not.toMatch(/keyPassword\s*[:=]\s*["'][^"']+/);
  });

  it('does not require the removed bootstrap password in Compose', () => {
    const compose = readFileSync(new URL('../../compose.yml', import.meta.url), 'utf8');

    expect(compose).not.toContain('DONELOG_PASSWORD');
  });

  it('targets the real application ID in instrumentation tests', () => {
    const gradle = read('../android/app/build.gradle');
    const appId = gradle.match(/applicationId\s+"([^"]+)"/)?.[1];
    const test = read('../android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java');

    expect(appId).toBeTruthy();
    expect(test).toContain(`assertEquals("${appId}", appContext.getPackageName())`);
  });

  it.each(['inter', 'instrument-serif', 'familjen-grotesk', 'ibm-plex-mono', 'jetbrains-mono'])(
    'bundles the %s font license with release assets',
    (font) => {
      const license = new URL(`../public/licenses/${font}.txt`, import.meta.url);

      expect(existsSync(license)).toBe(true);
      expect(readFileSync(license, 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
    },
  );

  it('bundles product and dependency license notices with release assets', () => {
    expect(readFileSync(new URL('../public/licenses/donelog-mit.txt', import.meta.url), 'utf8')).toContain('MIT License');
    expect(readFileSync(new URL('../public/licenses/third-party-notices.txt', import.meta.url), 'utf8')).toContain('Third-party notices');
  });

  it('keeps private workstation and deployment details out of publishable source', () => {
    const patterns = [
      { name: 'Windows workstation path', regex: /\b[A-Za-z]:\\[^\s"'`<>]+/ },
      {
        name: 'private LAN address',
        regex: /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/,
      },
      {
        name: 'private deployment hostname',
        regex: /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:ts\.net|home\.lab|home\.arpa|lan|localdomain|internal)\b/i,
      },
      { name: 'operator-specific deployment path', regex: /\/(?:opt|srv|home)\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*/i },
    ];
    const violations: string[] = [];

    for (const { path, source } of publishableSources()) {
      for (const { name, regex } of patterns) {
        const match = source.match(regex);
        if (match) violations.push(`${path}: ${name} (${match[0]})`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('uses generic Telegram examples in settings source and fixtures', () => {
    const paths = [
      'web/src/pages/Settings.tsx',
      'web/src/lib/settings-api.ts',
      'web/src/lib/settings-payload.test.ts',
    ];
    const allowedHandles = new Set(['@BotFather', '@example_bot', '@your_bot']);
    const allowedChatIds = new Set(['100000001']);
    const violations: string[] = [];

    for (const path of paths) {
      const source = readFileSync(new URL(path, repoRoot), 'utf8');
      const lines = source.split('\n').filter((line) => /(?:tg_|telegram|botfather|chat id|chat_id)/i.test(line));
      for (const line of lines) {
        for (const match of line.matchAll(/@[A-Za-z][A-Za-z0-9_]{4,}/g)) {
          if (!allowedHandles.has(match[0])) violations.push(`${path}: ${match[0]}`);
        }
        for (const match of line.matchAll(/\b\d{8,12}\b/g)) {
          if (!allowedChatIds.has(match[0])) violations.push(`${path}: realistic chat ID example`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
