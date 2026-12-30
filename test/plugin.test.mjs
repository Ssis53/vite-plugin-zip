import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { viteZip } from '../lib/index.mjs';

function createLogger() {
  const logs = { info: [], warn: [], error: [] };
  return {
    logs,
    logger: {
      info(msg) {
        logs.info.push(String(msg));
      },
      warn(msg) {
        logs.warn.push(String(msg));
      },
      error(msg) {
        logs.error.push(String(msg));
      },
      hasWarned: false,
    },
  };
}

function createTempDir(prefix = 'vite-plugin-zip-unit-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFiles(rootDir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(rootDir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

test('validates explicit empty string folderPath and outPath', () => {
  assert.throws(() => viteZip({ folderPath: '' }), /folderPath must be a non-empty string/);
  assert.throws(() => viteZip({ folderPath: '   ' }), /folderPath must be a non-empty string/);
  assert.throws(() => viteZip({ outPath: '' }), /outPath must be a non-empty string/);
  assert.throws(() => viteZip({ outPath: '   ' }), /outPath must be a non-empty string/);
  assert.doesNotThrow(() => viteZip());
  assert.doesNotThrow(() => viteZip({}));
  assert.doesNotThrow(() => viteZip({ zipName: '' }));
});

test('supports zero-config using Vite resolved root and custom build.outDir', async () => {
  const base = createTempDir();
  const outDir = path.join(base, 'build', 'client');
  writeFiles(outDir, { 'index.html': '<div>hello</div>', 'main.js': 'export {}' });

  try {
    const { logger, logs } = createLogger();
    const plugin = viteZip();
    plugin.configResolved({
      root: base,
      build: { outDir: 'build/client', write: true },
      logger,
    });
    await plugin.closeBundle();

    const zipPath = path.join(base, 'client.zip');
    assert.ok(fs.existsSync(zipPath), 'expected client.zip in resolved root');

    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    assert.ok(zip.file('client/index.html'));
    assert.ok(zip.file('client/main.js'));
    assert.ok(logs.info.some((msg) => msg.includes('zip folder successfully: client.zip')));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('resolves relative folderPath and outPath against Vite root', async () => {
  const base = createTempDir();
  writeFiles(path.join(base, 'custom-dist'), { 'app.txt': 'relative' });

  try {
    const { logger } = createLogger();
    const plugin = viteZip({
      folderPath: 'custom-dist',
      outPath: 'artifacts/zips',
      zipName: 'release.zip',
    });
    plugin.configResolved({ root: base, build: { outDir: 'dist' }, logger });
    await plugin.closeBundle();

    const zipPath = path.join(base, 'artifacts/zips/release.zip');
    assert.ok(fs.existsSync(zipPath));
    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    assert.equal(await zip.file('custom-dist/app.txt').async('string'), 'relative');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('automatically creates nested outPath and zipName subdirectories', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'a.txt': 'ok' });

  try {
    const { logger } = createLogger();
    const plugin = viteZip({
      folderPath: dist,
      outPath: path.join(base, 'deep/output'),
      zipName: 'v1/bundle.zip',
    });
    plugin.configResolved({ logger });
    await plugin.closeBundle();

    const zipPath = path.join(base, 'deep/output/v1/bundle.zip');
    assert.ok(fs.existsSync(zipPath));
    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    assert.equal(await zip.file('dist/a.txt').async('string'), 'ok');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('skips zipping when enabled is false', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'a.txt': 'ok' });

  try {
    const { logger, logs } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: base, enabled: false });
    plugin.configResolved({ logger });
    await plugin.closeBundle();

    assert.equal(fs.existsSync(path.join(base, 'dist.zip')), false);
    assert.equal(logs.info.length, 0);
    assert.equal(logs.error.length, 0);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('skips zipping when Vite build.write is false and resumes if reset to true', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'a.txt': 'ok' });

  try {
    const { logger } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: base });
    plugin.configResolved({ root: base, build: { outDir: 'dist', write: false }, logger });
    await plugin.closeBundle();
    assert.equal(fs.existsSync(path.join(base, 'dist.zip')), false);

    plugin.configResolved({ root: base, build: { outDir: 'dist', write: true }, logger });
    await plugin.closeBundle();
    assert.equal(fs.existsSync(path.join(base, 'dist.zip')), true);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('skips zipping and does not delete folder when closeBundle receives build error', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'keep.txt': 'important' });

  try {
    const { logger, logs } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: base, deleteFolder: true });
    plugin.configResolved({ logger });
    await plugin.closeBundle(new Error('Rollup compilation failed'));

    assert.equal(fs.existsSync(path.join(base, 'dist.zip')), false);
    assert.equal(fs.existsSync(path.join(dist, 'keep.txt')), true);
    assert.equal(logs.info.length, 0);
    assert.equal(logs.error.length, 0);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('deletes source folder after zipping succeeds when deleteFolder is true', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'index.html': '<p>bye</p>', 'nested/a.js': '1' });

  try {
    const { logger } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: base, deleteFolder: true });
    plugin.configResolved({ logger });
    await plugin.closeBundle();

    assert.equal(fs.existsSync(dist), false);
    assert.equal(fs.existsSync(path.join(base, 'dist.zip')), true);
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(base, 'dist.zip')));
    assert.equal(await zip.file('dist/nested/a.js').async('string'), '1');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('does not misclassify sibling directory with shared prefix as inside folderPath', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  const siblingOut = path.join(base, 'dist-output');
  writeFiles(dist, { 'index.html': 'ok' });

  try {
    const { logger } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: siblingOut, deleteFolder: true });
    plugin.configResolved({ logger });
    await plugin.closeBundle();

    assert.equal(fs.existsSync(dist), false);
    assert.equal(fs.existsSync(path.join(siblingOut, 'dist.zip')), true);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('avoids self-inclusion when outPath is inside folderPath and deleteFolder is false', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'index.html': 'v1' });

  try {
    const { logger } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: dist, zipName: 'dist.zip' });
    plugin.configResolved({ logger });

    // Run twice to ensure existing dist.zip inside dist is skipped on rebuild
    await plugin.closeBundle();
    fs.writeFileSync(path.join(dist, 'index.html'), 'v2');
    await plugin.closeBundle();

    const zipPath = path.join(dist, 'dist.zip');
    assert.ok(fs.existsSync(zipPath));

    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    const keys = Object.keys(zip.files);
    assert.ok(!keys.some((k) => k.endsWith('dist.zip')), `zip should not contain itself: ${keys}`);
    assert.ok(!keys.some((k) => k.endsWith('.tmp')), `zip should not contain temp files: ${keys}`);
    assert.equal(await zip.file('dist/index.html').async('string'), 'v2');

    // No leftover .tmp files in dist
    const remaining = fs.readdirSync(dist);
    assert.ok(!remaining.some((f) => f.endsWith('.tmp')));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('throws and preserves files when deleteFolder is true and output zip is inside folderPath', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'keep.txt': 'safe' });

  try {
    const { logger, logs } = createLogger();
    const plugin = viteZip({
      folderPath: dist,
      outPath: dist,
      zipName: 'inside.zip',
      deleteFolder: true,
    });
    plugin.configResolved({ logger });

    await assert.rejects(() => plugin.closeBundle(), /Cannot delete folder/);
    assert.equal(fs.existsSync(path.join(dist, 'keep.txt')), true);
    assert.ok(logs.error.some((msg) => msg.includes('Cannot delete folder')));
    assert.ok(logs.error.some((msg) => msg.includes('zip folder failed')));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('logs readable error and rethrows when source folder is missing or is a file', async () => {
  const base = createTempDir();
  const missing = path.join(base, 'does-not-exist');
  const filePath = path.join(base, 'plain.txt');
  fs.writeFileSync(filePath, 'not a dir');

  try {
    const first = createLogger();
    const plugin1 = viteZip({ folderPath: missing, outPath: base });
    plugin1.configResolved({ logger: first.logger });

    await assert.rejects(() => plugin1.closeBundle(), /Source folder does not exist/);
    assert.ok(first.logs.error.some((msg) => msg.includes('Source folder does not exist')));
    assert.ok(!first.logs.error.includes('{}'));

    const second = createLogger();
    const plugin2 = viteZip({ folderPath: filePath, outPath: base });
    plugin2.configResolved({ logger: second.logger });

    await assert.rejects(() => plugin2.closeBundle(), /Source path is not a directory/);
    assert.ok(second.logs.error.some((msg) => msg.includes('Source path is not a directory')));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('cleans up temporary file when writing output zip fails', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  const outDir = path.join(base, 'out');
  writeFiles(dist, { 'a.txt': 'hello' });
  // Create a directory where the target zip file should be written to force rename failure
  fs.mkdirSync(path.join(outDir, 'dist.zip'), { recursive: true });

  try {
    const { logger } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: outDir, deleteFolder: true });
    plugin.configResolved({ logger });

    await assert.rejects(() => plugin.closeBundle());
    // Source folder must not be deleted on failure
    assert.equal(fs.existsSync(path.join(dist, 'a.txt')), true);
    // Temp file must be cleaned up
    const filesInOut = fs.readdirSync(outDir);
    assert.deepEqual(filesInOut, ['dist.zip']);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('isolates logger and config across multiple concurrent plugin instances', async () => {
  const base = createTempDir();
  const distA = path.join(base, 'dist-a');
  const distB = path.join(base, 'dist-b');
  writeFiles(distA, { 'a.txt': 'A' });
  writeFiles(distB, { 'b.txt': 'B' });

  try {
    const logA = createLogger();
    const logB = createLogger();

    const pluginA = viteZip({ folderPath: distA, outPath: base, zipName: 'a.zip' });
    const pluginB = viteZip({ folderPath: distB, outPath: base, zipName: 'b.zip' });

    pluginA.configResolved({ logger: logA.logger });
    pluginB.configResolved({ logger: logB.logger });

    await Promise.all([pluginA.closeBundle(), pluginB.closeBundle()]);

    assert.ok(logA.logs.info.some((m) => m.includes('a.zip')));
    assert.ok(!logA.logs.info.some((m) => m.includes('b.zip')));
    assert.ok(logB.logs.info.some((m) => m.includes('b.zip')));
    assert.ok(!logB.logs.info.some((m) => m.includes('a.zip')));

    const zipA = await JSZip.loadAsync(fs.readFileSync(path.join(base, 'a.zip')));
    const zipB = await JSZip.loadAsync(fs.readFileSync(path.join(base, 'b.zip')));
    assert.equal(await zipA.file('dist-a/a.txt').async('string'), 'A');
    assert.equal(await zipB.file('dist-b/b.txt').async('string'), 'B');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('works with console fallback when configResolved is not called', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'fallback.txt': 'ok' });

  const originalInfo = console.info;
  const captured = [];
  console.info = (msg) => captured.push(String(msg));

  try {
    const plugin = viteZip({ folderPath: dist, outPath: base });
    await plugin.closeBundle();

    assert.ok(fs.existsSync(path.join(base, 'dist.zip')));
    assert.ok(captured.some((m) => m.includes('zip folder successfully: dist.zip')));
  } finally {
    console.info = originalInfo;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('skips zipping when Rollup 2/3 calls closeBundle without error arg after buildEnd or generate failure', async () => {
  const base = createTempDir();
  const dist = path.join(base, 'dist');
  writeFiles(dist, { 'keep.txt': 'important' });

  try {
    const { logger } = createLogger();
    const plugin = viteZip({ folderPath: dist, outPath: base, deleteFolder: true });
    plugin.configResolved({ logger });

    // Case 1: Rollup 2/3 buildEnd(error) followed by closeBundle() with no args
    plugin.buildStart();
    plugin.buildEnd(new Error('module not found'));
    await plugin.closeBundle();
    assert.equal(fs.existsSync(path.join(base, 'dist.zip')), false);
    assert.equal(fs.existsSync(path.join(dist, 'keep.txt')), true);

    // Case 2: generateBundle fails before writeBundle runs
    plugin.buildStart();
    plugin.buildEnd();
    plugin.renderStart();
    await plugin.closeBundle();
    assert.equal(fs.existsSync(path.join(base, 'dist.zip')), false);
    assert.equal(fs.existsSync(path.join(dist, 'keep.txt')), true);

    // Case 3: subsequent successful build in watch mode resumes zipping
    plugin.buildStart();
    plugin.buildEnd();
    plugin.renderStart();
    plugin.writeBundle();
    await plugin.closeBundle();
    assert.equal(fs.existsSync(path.join(base, 'dist.zip')), true);
    assert.equal(fs.existsSync(dist), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('resolves symlinks in outPath for deleteFolder guard and self-inclusion prevention', async () => {
  const base = createTempDir();
  const realDist = path.join(base, 'real-dist');
  const linkDist = path.join(base, 'link-dist');
  writeFiles(realDist, { 'index.html': 'v1' });
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(realDist, linkDist, linkType);

  try {
    const { logger } = createLogger();
    const deletePlugin = viteZip({
      folderPath: realDist,
      outPath: linkDist,
      zipName: 'app.zip',
      deleteFolder: true,
    });
    deletePlugin.configResolved({ logger });

    await assert.rejects(() => deletePlugin.closeBundle(), /Cannot delete folder/);
    assert.equal(fs.existsSync(path.join(realDist, 'index.html')), true);

    // With deleteFolder: false, rebuilds via symlinked outPath must not pack the zip into itself
    const keepPlugin = viteZip({
      folderPath: realDist,
      outPath: linkDist,
      zipName: 'app.zip',
      deleteFolder: false,
    });
    keepPlugin.configResolved({ logger });
    await keepPlugin.closeBundle();
    fs.writeFileSync(path.join(realDist, 'index.html'), 'v2');
    await keepPlugin.closeBundle();

    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(realDist, 'app.zip')));
    const keys = Object.keys(zip.files);
    assert.ok(!keys.some((k) => k.endsWith('app.zip')), `zip should not contain itself: ${keys}`);
    assert.equal(await zip.file('real-dist/index.html').async('string'), 'v2');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('preserves non-ENOENT stat errors instead of reporting Source folder does not exist', async (t) => {
  const base = createTempDir();
  const loopA = path.join(base, 'loop-a');
  const loopB = path.join(base, 'loop-b');

  try {
    try {
      fs.symlinkSync(loopB, loopA);
      fs.symlinkSync(loopA, loopB);
    } catch (err) {
      if (process.platform === 'win32' && (err.code === 'EPERM' || err.code === 'EACCES')) {
        t.skip('Creating symlinks on Windows requires elevated privileges or Developer Mode');
        return;
      }
      throw err;
    }

    const { logger } = createLogger();
    const plugin = viteZip({ folderPath: loopA, outPath: base });
    plugin.configResolved({ logger });

    await assert.rejects(
      () => plugin.closeBundle(),
      (err) => err?.code === 'ELOOP' && !String(err.message).includes('Source folder does not exist'),
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
