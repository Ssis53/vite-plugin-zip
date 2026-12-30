import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { viteZip } from '../lib/index.mjs';

const BACKSLASH = String.fromCharCode(92);
function createLogger() {
  const logs = { info: [], warn: [], error: [] };
  return {
    logs,
    logger: {
      info(msg) {
        logs.info.push(msg);
      },
      warn(msg) {
        logs.warn.push(msg);
      },
      error(msg) {
        logs.error.push(msg);
      },
      hasWarned: false,
    },
  };
}

function createFixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-zip-'));
  const dist = path.join(base, 'dist');
  const files = {
    'index.html': '<html></html>',
    'assets/js/app.js': 'console.log(1)',
    'assets/js/my file.js': 'console.log(2)',
    'assets/css/app.css': 'body{}',
    '中文目录/文件.txt': '你好',
  };

  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dist, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  return { base, dist, files };
}

async function buildZip(options, setupFixture) {
  const fixture = createFixture();
  const { base, dist } = fixture;
  const { logger, logs } = createLogger();
  try {
    if (setupFixture) {
      setupFixture(fixture);
    }
    const plugin = viteZip({ folderPath: dist, outPath: base, ...options });
    plugin.configResolved({ logger });
    await plugin.closeBundle();

    const zipName = options?.zipName?.trim() || 'dist.zip';
    const zipFile = path.resolve(base, zipName);
    assert.ok(fs.existsSync(zipFile), `zip not found: ${zipFile}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(zipFile));
    return { zip, keys: Object.keys(zip.files), logs };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

function assertPortableEntryNames(keys) {
  for (const key of keys) {
    assert.ok(!key.includes(BACKSLASH), `entry contains backslash: ${JSON.stringify(key)}`);
    assert.ok(!key.startsWith('/'), `entry is absolute: ${JSON.stringify(key)}`);
    assert.ok(!/^[A-Za-z]:/.test(key), `entry contains drive letter: ${JSON.stringify(key)}`);
  }
}

test('zip entry names use forward slashes with the main folder and preserve content', async () => {
  const { zip, keys } = await buildZip({});
  assertPortableEntryNames(keys);
  assert.ok(keys.includes('dist/index.html'));
  assert.ok(keys.includes('dist/assets/js/app.js'));
  assert.ok(keys.includes('dist/assets/js/my file.js'));
  assert.ok(keys.includes('dist/中文目录/文件.txt'));
  assert.equal(await zip.file('dist/中文目录/文件.txt').async('string'), '你好');
  assert.equal(await zip.file('dist/assets/js/app.js').async('string'), 'console.log(1)');
});

test('zip entry names use forward slashes without the main folder', async () => {
  const { zip, keys } = await buildZip({ withoutMainFolder: true });
  assertPortableEntryNames(keys);
  assert.ok(keys.includes('index.html'));
  assert.ok(keys.includes('assets/js/app.js'));
  assert.ok(keys.includes('assets/js/my file.js'));
  assert.ok(keys.includes('中文目录/文件.txt'));
  assert.equal(await zip.file('index.html').async('string'), '<html></html>');
  assert.ok(!keys.some((key) => key === 'dist/' || key.startsWith('dist/')));
});

test('preserves empty subdirectories with and without main folder', async () => {
  const withMain = await buildZip({}, ({ dist }) => {
    fs.mkdirSync(path.join(dist, 'empty-dir'), { recursive: true });
    fs.mkdirSync(path.join(dist, 'nested/deep-empty'), { recursive: true });
  });
  assertPortableEntryNames(withMain.keys);
  assert.ok(withMain.keys.includes('dist/empty-dir/'));
  assert.ok(withMain.keys.includes('dist/nested/deep-empty/'));
  assert.equal(withMain.zip.files['dist/empty-dir/'].dir, true);

  const withoutMain = await buildZip({ withoutMainFolder: true }, ({ dist }) => {
    fs.mkdirSync(path.join(dist, 'empty-dir'), { recursive: true });
  });
  assertPortableEntryNames(withoutMain.keys);
  assert.ok(withoutMain.keys.includes('empty-dir/'));
  assert.equal(withoutMain.zip.files['empty-dir/'].dir, true);
});

test('handles completely empty source folder gracefully', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-zip-empty-'));
  const emptyDist = path.join(base, 'dist');
  fs.mkdirSync(emptyDist, { recursive: true });
  const { logger } = createLogger();

  try {
    const plugin1 = viteZip({ folderPath: emptyDist, outPath: base, zipName: 'with-main.zip' });
    plugin1.configResolved({ logger });
    await plugin1.closeBundle();
    const zip1 = await JSZip.loadAsync(fs.readFileSync(path.join(base, 'with-main.zip')));
    assert.deepEqual(Object.keys(zip1.files), ['dist/']);

    const plugin2 = viteZip({
      folderPath: emptyDist,
      outPath: base,
      zipName: 'without-main.zip',
      withoutMainFolder: true,
    });
    plugin2.configResolved({ logger });
    await plugin2.closeBundle();
    const zip2 = await JSZip.loadAsync(fs.readFileSync(path.join(base, 'without-main.zip')));
    assert.deepEqual(Object.keys(zip2.files), []);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('packs valid symbolic links while skipping broken and cyclic links with warnings', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-zip-symlink-'));
  const dist = path.join(base, 'dist');
  const sharedDir = path.join(base, 'shared');
  fs.mkdirSync(dist, { recursive: true });
  fs.mkdirSync(sharedDir, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<h1>ok</h1>');
  fs.writeFileSync(path.join(sharedDir, 'config.json'), '{"ok":true}');
  fs.writeFileSync(path.join(sharedDir, 'nested.txt'), 'from-shared-dir');

  try {
    try {
      fs.symlinkSync(
        path.join(sharedDir, 'config.json'),
        path.join(dist, 'linked-config.json'),
      );
      fs.symlinkSync(sharedDir, path.join(dist, 'linked-dir'), 'dir');
      fs.symlinkSync(
        path.join(dist, 'non-existent-target'),
        path.join(dist, 'broken-link'),
      );
      fs.symlinkSync(dist, path.join(dist, 'loop-link'), 'dir');
    } catch (err) {
      if (process.platform === 'win32' && (err.code === 'EPERM' || err.code === 'EACCES')) {
        t.skip('Creating symlinks on Windows requires elevated privileges or Developer Mode');
        return;
      }
      throw err;
    }

    const { logger, logs } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: base });
    plugin.configResolved({ logger });
    await plugin.closeBundle();

    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(base, 'dist.zip')));
    const keys = Object.keys(zip.files);
    assert.ok(keys.includes('dist/index.html'));
    assert.equal(
      await zip.file('dist/linked-config.json').async('string'),
      '{"ok":true}',
    );
    assert.equal(
      await zip.file('dist/linked-dir/nested.txt').async('string'),
      'from-shared-dir',
    );
    assert.ok(!keys.some((k) => k.includes('broken-link') || k.includes('loop-link')));
    assert.equal(logs.warn.length, 2);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
