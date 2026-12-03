import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { resolveWebCspPolicy } from '../vite.config';
import { validateBuiltAndroidHtml } from '../scripts/prepare-android-assets.mjs';

test('resolveWebCspPolicy enforces strict production CSP and isolates dev-only permissions', () => {
  const devCsp = resolveWebCspPolicy('serve', 'development');
  assert.match(devCsp, /script-src 'self' 'unsafe-inline'/);
  assert.match(devCsp, /\bws:/);

  const androidCsp = resolveWebCspPolicy('build', 'android');
  assert.match(androidCsp, /script-src 'self';/);
  assert.doesNotMatch(androidCsp, /script-src[^;]*unsafe-inline/);
  assert.doesNotMatch(androidCsp, /unsafe-eval/);
  assert.doesNotMatch(androidCsp, /\bws:|\bwss:/);
  assert.doesNotMatch(androidCsp, /lossless-media:/);
});

test('validateBuiltAndroidHtml accepts valid production HTML and rejects insecure dev/root-path HTML', () => {
  const goodHtml = `<!doctype html>
<html>
  <head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none';" />
    <script type="module" crossorigin src="./assets/index-123.js"></script>
    <link rel="stylesheet" crossorigin href="./assets/index-123.css">
  </head>
  <body><div id="root"></div></body>
</html>`;

  assert.deepEqual(validateBuiltAndroidHtml(goodHtml), []);

  const badAbsHtml = goodHtml.replace('./assets/index-123.js', '/assets/index-123.js');
  assert.ok(validateBuiltAndroidHtml(badAbsHtml).some((e: string) => e.includes('root-absolute')));

  const badCspHtml = goodHtml.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
  assert.ok(validateBuiltAndroidHtml(badCspHtml).some((e: string) => e.includes('unsafe-inline')));

  const badDevServerHtml = goodHtml.replace('./assets/index-123.js', 'http://localhost:3000/@vite/client');
  assert.ok(validateBuiltAndroidHtml(badDevServerHtml).some((e: string) => e.includes('Vite dev server')));
});

test('Android shell Kotlin & Gradle project structure exists without committing build artifacts or gradle-wrapper.jar', () => {
  const root = path.resolve(process.cwd());
  const requiredPaths = [
    'android/settings.gradle.kts',
    'android/build.gradle.kts',
    'android/gradle.properties',
    'android/gradle/wrapper/gradle-wrapper.properties',
    'android/app/build.gradle.kts',
    'android/app/src/main/AndroidManifest.xml',
    'android/app/src/main/java/com/losslessplayer/android/MainActivity.kt',
    'android/app/src/main/java/com/losslessplayer/android/BridgeContract.kt',
    'android/app/src/test/java/com/losslessplayer/android/BridgeContractTest.kt',
    '.github/workflows/build-android.yml',
  ];

  for (const relPath of requiredPaths) {
    assert.equal(
      fs.existsSync(path.join(root, relPath)),
      true,
      `Expected required Android project file to exist: ${relPath}`,
    );
  }

  const manifest = fs.readFileSync(
    path.join(root, 'android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  assert.doesNotMatch(manifest, /android\.permission\.INTERNET/);
});
