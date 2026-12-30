import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { build as viteBuild, createServer as createViteServer } from 'vite';
import { viteZip as viteZipEsm } from '../lib/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

function createMiniViteApp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-zip-env-'));
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<!doctype html><html><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>',
  );
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'src', 'main.js'),
    'export const message = "hello vite-plugin-zip"; console.log(message);',
  );
  return root;
}

test('ESM environment: end-to-end Vite production build produces valid zip', async () => {
  const root = createMiniViteApp();
  try {
    await viteBuild({
      root,
      logLevel: 'silent',
      build: {
        outDir: 'custom-out',
      },
      plugins: [viteZipEsm()],
    });

    const zipPath = path.join(root, 'custom-out.zip');
    assert.ok(fs.existsSync(zipPath), `expected zip at ${zipPath}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    const keys = Object.keys(zip.files);
    assert.ok(keys.includes('custom-out/index.html'));
    assert.ok(keys.some((k) => k.startsWith('custom-out/assets/') && k.endsWith('.js')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CJS environment: require(lib/index.cjs) works in Node CJS runtime and Vite build', async () => {
  const root = createMiniViteApp();
  const cjsEntry = path.resolve(repoRoot, 'lib/index.cjs');

  try {
    // 1. Direct createRequire check inside ESM test runner
    const cjsMod = require(cjsEntry);
    assert.equal(typeof cjsMod.viteZip, 'function');

    await viteBuild({
      root,
      logLevel: 'silent',
      plugins: [
        cjsMod.viteZip({
          outPath: path.join(root, 'cjs-out'),
          zipName: 'from-cjs.zip',
          withoutMainFolder: true,
        }),
      ],
    });

    const zipPath = path.join(root, 'cjs-out', 'from-cjs.zip');
    assert.ok(fs.existsSync(zipPath));
    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    assert.ok(zip.file('index.html'));

    // 2. Isolated pure CommonJS subprocess check
    const cjsScript = path.join(root, 'run-cjs.cjs');
    const cjsDist = path.join(root, 'sub-dist');
    fs.mkdirSync(cjsDist, { recursive: true });
    fs.writeFileSync(path.join(cjsDist, 'check.txt'), 'cjs-subprocess');
    fs.writeFileSync(
      cjsScript,
      `
      const { viteZip } = require(${JSON.stringify(cjsEntry)});
      const plugin = viteZip({
        folderPath: ${JSON.stringify(cjsDist)},
        outPath: ${JSON.stringify(root)},
        zipName: 'subprocess.zip',
      });
      plugin.configResolved({ logger: { info() {}, warn() {}, error() {} } });
      plugin.closeBundle().catch((err) => {
        console.error(err);
        process.exit(1);
      });
      `,
    );
    execFileSync(process.execPath, [cjsScript], { stdio: 'pipe' });

    const subZipPath = path.join(root, 'subprocess.zip');
    assert.ok(fs.existsSync(subZipPath));
    const subZip = await JSZip.loadAsync(fs.readFileSync(subZipPath));
    assert.equal(await subZip.file('sub-dist/check.txt').async('string'), 'cjs-subprocess');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Dev vs Production environment: plugin stays inactive in dev server and active in build', async () => {
  const root = createMiniViteApp();
  const dist = path.join(root, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'stale.txt'), 'should-not-be-zipped-in-dev');

  try {
    // Development server environment (apply: 'build' should exclude plugin)
    const server = await createViteServer({
      root,
      logLevel: 'silent',
      server: { middlewareMode: true },
      plugins: [viteZipEsm({ folderPath: dist, outPath: root, zipName: 'dev.zip' })],
    });
    try {
      const hasPlugin = server.config.plugins.some((p) => p.name === 'vite-plugin-zip-file');
      assert.equal(hasPlugin, false, 'plugin should not be active in dev server mode');
    } finally {
      await server.close();
    }
    assert.equal(fs.existsSync(path.join(root, 'dev.zip')), false);

    // Production build environment
    await viteBuild({
      root,
      mode: 'production',
      logLevel: 'silent',
      plugins: [viteZipEsm({ outPath: root, zipName: 'prod.zip' })],
    });
    assert.equal(fs.existsSync(path.join(root, 'prod.zip')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Vite build fails with rejected promise when zipping fails', async () => {
  const root = createMiniViteApp();
  try {
    await assert.rejects(
      () =>
        viteBuild({
          root,
          logLevel: 'silent',
          plugins: [
            viteZipEsm({
              folderPath: path.join(root, 'non-existent-folder'),
              outPath: root,
            }),
          ],
        }),
      /Source folder does not exist/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Vite build failures across build, renderChunk, and generateBundle skip zipping and keep dist', async () => {
  for (const scenario of [
    {
      name: 'unresolved-import',
      mainCode: 'import "./does-not-exist.js";',
      extraPlugin: null,
    },
    {
      name: 'renderChunk-error',
      mainCode: 'export const x = 1; console.log(x);',
      extraPlugin: {
        name: 'boom-render',
        renderChunk() {
          throw new Error('renderChunk boom');
        },
      },
    },
    {
      name: 'generateBundle-error',
      mainCode: 'export const x = 1; console.log(x);',
      extraPlugin: {
        name: 'boom-generate',
        generateBundle() {
          throw new Error('generateBundle boom');
        },
      },
    },
  ]) {
    const root = createMiniViteApp();
    try {
      fs.writeFileSync(path.join(root, 'src', 'main.js'), scenario.mainCode);
      const dist = path.join(root, 'dist');
      fs.mkdirSync(dist, { recursive: true });
      fs.writeFileSync(path.join(dist, 'keep.txt'), 'do-not-delete');

      const plugins = [
        ...(scenario.extraPlugin ? [scenario.extraPlugin] : []),
        viteZipEsm({ deleteFolder: true }),
      ];

      await assert.rejects(() =>
        viteBuild({
          root,
          logLevel: 'silent',
          build: { emptyOutDir: false },
          plugins,
        }),
      );

      assert.equal(
        fs.existsSync(path.join(root, 'dist.zip')),
        false,
        `${scenario.name}: should not emit dist.zip on failed build`,
      );
      assert.equal(
        fs.existsSync(path.join(dist, 'keep.txt')),
        true,
        `${scenario.name}: should preserve existing dist on failed build`,
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('TypeScript declarations compile cleanly in Bundler, Node16 ESM, and Node16 CJS consumers', () => {
  const dtsPath = path.join(repoRoot, 'lib/index.d.ts');
  const dctsPath = path.join(repoRoot, 'lib/index.d.cts');
  assert.ok(fs.existsSync(dtsPath), 'lib/index.d.ts must exist');
  assert.ok(fs.existsSync(dctsPath), 'lib/index.d.cts must exist');
  const dts = fs.readFileSync(dtsPath, 'utf8');
  const dcts = fs.readFileSync(dctsPath, 'utf8');
  assert.match(dts, /export interface ViteZipConfig/);
  assert.match(dts, /export declare const viteZip/);
  assert.match(dcts, /resolution-mode/);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-zip-tsc-'));
  try {
    const nmDir = path.join(tempDir, 'node_modules');
    fs.mkdirSync(nmDir, { recursive: true });
    // Use directory junctions on Windows so non-elevated runners can create links
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(repoRoot, path.join(nmDir, 'vite-plugin-zip-file'), linkType);
    fs.symlinkSync(
      path.join(repoRoot, 'node_modules/vite'),
      path.join(nmDir, 'vite'),
      linkType,
    );

    const esmConsumer = path.join(tempDir, 'consumer.mts');
    fs.writeFileSync(
      esmConsumer,
      `
      import type { PluginOption } from 'vite';
      import { viteZip, type ViteZipConfig } from 'vite-plugin-zip-file';

      const fullConfig: ViteZipConfig = {
        enabled: true,
        folderPath: 'dist',
        outPath: '.',
        zipName: 'app.zip',
        deleteFolder: false,
        withoutMainFolder: true,
      };

      const plugins: PluginOption[] = [
        viteZip(),
        viteZip({}),
        viteZip(fullConfig),
      ];
      void plugins;
      `,
    );

    const cjsConsumer = path.join(tempDir, 'consumer.cts');
    fs.writeFileSync(
      cjsConsumer,
      `
      import { viteZip, type ViteZipConfig } from 'vite-plugin-zip-file';

      const cfg: ViteZipConfig = {
        folderPath: 'dist',
        outPath: '.',
      };
      const plugin = viteZip(cfg);
      const zeroCfgPlugin = viteZip();
      void plugin;
      void zeroCfgPlugin;
      `,
    );

    const tscBin = path.join(repoRoot, 'node_modules/typescript/bin/tsc');

    for (const mode of [
      { name: 'bundler', module: 'ESNext', moduleResolution: 'Bundler', file: esmConsumer },
      { name: 'node16-esm', module: 'Node16', moduleResolution: 'Node16', file: esmConsumer },
      { name: 'node16-cjs', module: 'Node16', moduleResolution: 'Node16', file: cjsConsumer },
    ]) {
      const tsconfigPath = path.join(tempDir, `tsconfig.${mode.name}.json`);
      fs.writeFileSync(
        tsconfigPath,
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: mode.module,
            moduleResolution: mode.moduleResolution,
            strict: true,
            noEmit: true,
            skipLibCheck: false,
          },
          files: [mode.file],
        }),
      );
      try {
        execFileSync(process.execPath, [tscBin, '-p', tsconfigPath], {
          cwd: tempDir,
          encoding: 'utf8',
          stdio: 'pipe',
        });
      } catch (err) {
        assert.fail(
          `tsc (${mode.name}) failed:\n${err.stdout || ''}\n${err.stderr || ''}`,
        );
      }
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
