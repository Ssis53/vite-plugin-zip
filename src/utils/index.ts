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
    const tempZipPath = path.join(
      zipOutputDir,
      `.${path.basename(zipFilePath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
    );

    let folderStat: fs.Stats;
    try {
      folderStat = await fs.promises.stat(folderPath);
    } catch {
      throw new Error(`Source folder does not exist: ${folderPath}`);
    }
    if (!folderStat.isDirectory()) {
      throw new Error(`Source path is not a directory: ${folderPath}`);
    }

    if (deleteFolder && isPathInside(folderPath, zipFilePath)) {
      throw new Error(
        `Cannot delete folder "${folderPath}" because output zip "${zipFilePath}" is inside it.`,
      );
    }

    const JSZipCtor = await loadJSZip();
    const zip = new JSZipCtor();
    const skipTargets = new Set<string>([
      normalizeForCompare(zipFilePath),
      normalizeForCompare(tempZipPath),
    ]);

    const addDirToZip = async (
      dirPath: string,
      zipPrefix = '',
      depth = 0,
    ): Promise<void> => {
      const entries = (await fs.promises.readdir(dirPath)).sort();
      let currentPrefix = zipPrefix;
      if (!withoutMainFolder || depth !== 0) {
        currentPrefix += `${path.basename(dirPath)}${ZIP_PATH_SEP}`;
      }

      let addedEntries = 0;
      for (const entryName of entries) {
        const fullPath = path.join(dirPath, entryName);
        if (skipTargets.has(normalizeForCompare(fullPath))) {
          continue;
        }

        const entryStat = await fs.promises.lstat(fullPath);
        if (entryStat.isSymbolicLink()) {
          pluginLogger.warn(
            `[vite-plugin-zip-file] - skip symbolic link: ${fullPath}`,
          );
          continue;
        }

        if (entryStat.isDirectory()) {
          await addDirToZip(fullPath, currentPrefix, depth + 1);
          addedEntries += 1;
        } else if (entryStat.isFile()) {
          const content = await fs.promises.readFile(fullPath);
          zip.file(`${currentPrefix}${entryName}`, content);
          addedEntries += 1;
        }
      }

      if (addedEntries === 0 && currentPrefix) {
        zip.folder(currentPrefix);
      }
    };

    await addDirToZip(folderPath, '', 0);
    await fs.promises.mkdir(zipOutputDir, { recursive: true });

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
    async closeBundle(error?: Error) {
      if (error || !enabled || !shouldWrite) {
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

