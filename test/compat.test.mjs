import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { viteZip } from '../lib/index.mjs';

test('plugin hooks adhere to legacy Vite 2+ / Rollup 2.78+ plain function contract', () => {
  const plugin = viteZip();

  assert.equal(plugin.name, 'vite-plugin-zip-file');
  assert.equal(plugin.apply, 'build');
  assert.equal(plugin.enforce, 'post');

  // Rollup 2 requires plain hook functions rather than Rollup 3+ object hooks ({ order, sequential, handler })
  assert.equal(typeof plugin.configResolved, 'function');
  assert.equal(typeof plugin.buildStart, 'function');
  assert.equal(typeof plugin.buildEnd, 'function');
  assert.equal(typeof plugin.renderStart, 'function');
  assert.equal(typeof plugin.renderError, 'function');
  assert.equal(typeof plugin.writeBundle, 'function');
  assert.equal(typeof plugin.closeBundle, 'function');

  // Ensure no Vite 6+ Environment API-only hook fields are required or emitted
  assert.equal('applyToEnvironment' in plugin, false);
  assert.equal('buildApp' in plugin, false);
  assert.equal('hotUpdate' in plugin, false);
});

test('works with minimal legacy Vite 2 / Rollup 2 style ResolvedConfig object', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-zip-legacy-'));
  const dist = path.join(base, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'legacy.js'), 'var x = 1;');

  const logs = [];
  const legacyLogger = {
    info(msg) {
      logs.push(String(msg));
    },
    warn() {},
    error() {},
  };

  try {
    // Simulate Vite 2 ResolvedConfig shape: root + build.outDir (without build.write / environments)
    const plugin = viteZip();
    plugin.configResolved({
      root: base,
      build: {
        outDir: 'dist',
      },
      logger: legacyLogger,
    });

    await plugin.closeBundle();

    const zipPath = path.join(base, 'dist.zip');
    assert.ok(fs.existsSync(zipPath), 'legacy Vite 2 config should produce dist.zip');
    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    assert.equal(await zip.file('dist/legacy.js').async('string'), 'var x = 1;');
    assert.ok(logs.some((msg) => msg.includes('zip folder successfully: dist.zip')));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('legacy explicit folderPath + outPath usage remains 100% backward compatible', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-zip-legacy-api-'));
  const dist = path.join(base, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), 'legacy-api');

  try {
    const plugin = viteZip({
      folderPath: dist,
      outPath: base,
      zipName: 'legacy-app.zip',
      enabled: true,
      deleteFolder: false,
      withoutMainFolder: false,
    });
    plugin.configResolved({
      logger: { info() {}, warn() {}, error() {} },
    });
    await plugin.closeBundle();

    const zipPath = path.join(base, 'legacy-app.zip');
    assert.ok(fs.existsSync(zipPath));
    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    assert.equal(await zip.file('dist/index.html').async('string'), 'legacy-api');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
