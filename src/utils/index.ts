/*
 * @Author: xiangfu.wu
 * @Date: 2022-08-18 15:30:35
 * @Description: 🚀
 * @FilePath: /vite-plugin-zip-file/src/utils/index.ts
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type JSZip from 'jszip';
import type { Logger, Plugin, ResolvedConfig } from 'vite';

// ZIP 条目路径必须固定使用正斜杠，不能跟随操作系统的路径分隔符
const ZIP_PATH_SEP = '/';

type PluginLogger = Pick<Logger, 'info' | 'warn' | 'error'>;
type JSZipConstructor = new () => JSZip;

export interface ViteZipConfig {
  /**
   * Whether the plugin is enabled.
   * @default true
   */
  enabled?: boolean;
  /**
   * Path to the source folder to be zipped.
   * Defaults to Vite's resolved `build.outDir` (typically `dist`).
   */
  folderPath?: string;
  /**
   * Output directory path for the generated zip file.
   * Defaults to Vite's resolved `root` (typically `process.cwd()`).
   */
  outPath?: string;
  /**
   * Output zip filename (can include a relative subdirectory).
   * Defaults to `<folderName>.zip` (e.g. `dist.zip`).
   */
  zipName?: string;
  /**
   * Whether to delete the source folder after zipping succeeds.
   * @default false
   */
  deleteFolder?: boolean;
  /**
   * Whether to omit the outermost source folder inside the zip archive.
   * @default false
   */
  withoutMainFolder?: boolean;
}

const normalizeForCompare = (targetPath: string): string => {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

const resolveRealPath = async (targetPath: string): Promise<string> => {
  let current = path.resolve(targetPath);
  const pendingSegments: string[] = [];

  while (true) {
    try {
      const realCurrent = await fs.promises.realpath(current);
      return pendingSegments.length > 0
        ? path.join(realCurrent, ...pendingSegments.reverse())
        : realCurrent;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        return path.resolve(targetPath);
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return path.resolve(targetPath);
      }
      pendingSegments.push(path.basename(current));
      current = parent;
    }
  }
};

const isPathInside = (parentDir: string, targetPath: string): boolean => {
  const rel = path.relative(
    normalizeForCompare(parentDir),
    normalizeForCompare(targetPath),
  );
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
};

const formatError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.stack ?? error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

const loadJSZip = async (): Promise<JSZipConstructor> => {
  const mod = (await import('jszip')) as unknown as
    | JSZipConstructor
    | { default?: JSZipConstructor | { default?: JSZipConstructor } };

  if (typeof mod === 'function') {
    return mod;
  }
  if (typeof mod?.default === 'function') {
    return mod.default;
  }
  if (typeof mod?.default?.default === 'function') {
    return mod.default.default;
  }
  throw new Error('Failed to load jszip module.');
};

export const viteZip = (customConfig: ViteZipConfig = {}): Plugin => {
  if (
    customConfig.folderPath !== undefined &&
    customConfig.folderPath.trim() === ''
  ) {
    throw new Error('config.folderPath must be a non-empty string.');
  }
  if (
    customConfig.outPath !== undefined &&
    customConfig.outPath.trim() === ''
  ) {
    throw new Error('config.outPath must be a non-empty string.');
  }

  const enabled = customConfig.enabled ?? true;
  const deleteFolder = Boolean(customConfig.deleteFolder);
  const withoutMainFolder = Boolean(customConfig.withoutMainFolder);

  let pluginLogger: PluginLogger = console;
  let resolvedRoot = process.cwd();
  let resolvedOutDir = 'dist';
  let shouldWrite = true;
  let sawBuildStart = false;
  let buildFailed = false;
  let pendingRenders = 0;
  let bundleWritten = false;

  const makeZip = async (): Promise<string> => {
    const folderPath =
      customConfig.folderPath !== undefined
        ? path.resolve(resolvedRoot, customConfig.folderPath)
        : path.resolve(resolvedRoot, resolvedOutDir);
    const outPath =
      customConfig.outPath !== undefined
        ? path.resolve(resolvedRoot, customConfig.outPath)
        : path.resolve(resolvedRoot);
    const zipName =
      customConfig.zipName?.trim() ||
      `${path.basename(folderPath) || 'archive'}.zip`;
    const zipFilePath = path.resolve(outPath, zipName);
    const zipOutputDir = path.dirname(zipFilePath);

    let folderStat: fs.Stats;
    try {
      folderStat = await fs.promises.stat(folderPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error(`Source folder does not exist: ${folderPath}`);
      }
      throw error;
    }
    if (!folderStat.isDirectory()) {
      throw new Error(`Source path is not a directory: ${folderPath}`);
    }

    const folderRealPath = await fs.promises.realpath(folderPath);
    const zipRealPath = await resolveRealPath(zipFilePath);

    if (
      deleteFolder &&
      (isPathInside(folderPath, zipFilePath) ||
        isPathInside(folderRealPath, zipRealPath))
    ) {
      throw new Error(
        `Cannot delete folder "${folderPath}" because output zip "${zipFilePath}" is inside it.`,
      );
    }

    const JSZipCtor = await loadJSZip();
    const zip = new JSZipCtor();
    const normalizedZipPath = normalizeForCompare(zipFilePath);
    const normalizedZipRealPath = normalizeForCompare(zipRealPath);

    const addDirToZip = async (
      dirPath: string,
      dirRealPath: string,
      zipPrefix: string,
      depth: number,
      ancestorRealPaths: Set<string>,
    ): Promise<void> => {
      const entries = (
        await fs.promises.readdir(dirPath, { withFileTypes: true })
      ).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

      let currentPrefix = zipPrefix;
      if (!withoutMainFolder || depth !== 0) {
        currentPrefix += `${path.basename(dirPath)}${ZIP_PATH_SEP}`;
      }

      let addedEntries = 0;
      for (const entry of entries) {
        const entryName = entry.name;
        const fullPath = path.join(dirPath, entryName);
        const entryRealPath = path.join(dirRealPath, entryName);
        if (
          normalizeForCompare(fullPath) === normalizedZipPath ||
          normalizeForCompare(entryRealPath) === normalizedZipRealPath
        ) {
          continue;
        }

        if (entry.isSymbolicLink()) {
          let targetStat: fs.Stats;
          let targetRealPath: string;
          try {
            [targetStat, targetRealPath] = await Promise.all([
              fs.promises.stat(fullPath),
              fs.promises.realpath(fullPath),
            ]);
          } catch {
            pluginLogger.warn(
              `[vite-plugin-zip-file] - skip broken symbolic link: ${fullPath}`,
            );
            continue;
          }

          const normalizedTargetRealPath = normalizeForCompare(targetRealPath);
          if (normalizedTargetRealPath === normalizedZipRealPath) {
            continue;
          }

          if (targetStat.isDirectory()) {
            if (ancestorRealPaths.has(normalizedTargetRealPath)) {
              pluginLogger.warn(
                `[vite-plugin-zip-file] - skip cyclic symbolic link: ${fullPath}`,
              );
              continue;
            }
            const nextAncestors = new Set(ancestorRealPaths);
            nextAncestors.add(normalizedTargetRealPath);
            await addDirToZip(
              fullPath,
              targetRealPath,
              currentPrefix,
              depth + 1,
              nextAncestors,
            );
            addedEntries += 1;
          } else if (targetStat.isFile()) {
            const content = await fs.promises.readFile(fullPath);
            zip.file(`${currentPrefix}${entryName}`, content);
            addedEntries += 1;
          }
          continue;
        }

        if (entry.isDirectory()) {
          const nextAncestors = new Set(ancestorRealPaths);
          nextAncestors.add(normalizeForCompare(entryRealPath));
          await addDirToZip(
            fullPath,
            entryRealPath,
            currentPrefix,
            depth + 1,
            nextAncestors,
          );
          addedEntries += 1;
        } else if (entry.isFile()) {
          const content = await fs.promises.readFile(fullPath);
          zip.file(`${currentPrefix}${entryName}`, content);
          addedEntries += 1;
        }
      }

      if (addedEntries === 0 && currentPrefix) {
        zip.folder(currentPrefix);
      }
    };

    await addDirToZip(
      folderPath,
      folderRealPath,
      '',
      0,
      new Set([normalizeForCompare(folderRealPath)]),
    );
    await fs.promises.mkdir(zipOutputDir, { recursive: true });

    const tempZipPath = path.join(
      zipOutputDir,
      `.${path.basename(zipFilePath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
    );

    try {
      const zipStream = zip.generateNodeStream({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: {
          level: 9,
        },
      });
      await pipeline(zipStream, fs.createWriteStream(tempZipPath));
      await fs.promises.rename(tempZipPath, zipFilePath);
    } catch (error) {
      await fs.promises.rm(tempZipPath, { force: true }).catch(() => {});
      throw error;
    }

    if (deleteFolder) {
      await fs.promises.rm(folderPath, { recursive: true, force: true });
    }

    return zipName;
  };

  return {
    name: 'vite-plugin-zip-file',
    apply: 'build',
    enforce: 'post',
    configResolved(config: ResolvedConfig) {
      if (config?.logger) {
        pluginLogger = config.logger;
      }
      if (config?.root) {
        resolvedRoot = config.root;
      }
      if (config?.build?.outDir) {
        resolvedOutDir = config.build.outDir;
      }
      shouldWrite = config?.build?.write !== false;
    },
    buildStart() {
      sawBuildStart = true;
      buildFailed = false;
      pendingRenders = 0;
      bundleWritten = false;
    },
    buildEnd(error?: Error) {
      if (error) {
        buildFailed = true;
      }
    },
    renderStart() {
      pendingRenders += 1;
    },
    renderError() {
      buildFailed = true;
    },
    writeBundle() {
      pendingRenders = Math.max(0, pendingRenders - 1);
      bundleWritten = true;
    },
    async closeBundle(error?: Error) {
      const skippedByLifecycle =
        buildFailed ||
        (sawBuildStart && (!bundleWritten || pendingRenders > 0));
      sawBuildStart = false;
      buildFailed = false;
      pendingRenders = 0;
      bundleWritten = false;

      if (error || skippedByLifecycle || !enabled || !shouldWrite) {
        return;
      }
      try {
        const zipFileName = await makeZip();
        pluginLogger.info(
          `\n✨ [vite-plugin-zip-file] - zip folder successfully: ${zipFileName} \n`,
        );
      } catch (err) {
        pluginLogger.error(formatError(err));
        pluginLogger.error(
          '\n❌ [vite-plugin-zip-file] - zip folder failed. \n',
        );
        throw err;
      }
    },
  };
};

