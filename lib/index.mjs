import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
// src/utils/index.ts
var ZIP_PATH_SEP = "/";
var normalizeForCompare = (targetPath) => {
	const resolved = path.resolve(targetPath);
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};
var isPathInside = (parentDir, targetPath) => {
	const rel = path.relative(normalizeForCompare(parentDir), normalizeForCompare(targetPath));
	return rel === "" || rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
var formatError = (error) => {
	if (error instanceof Error) return error.stack ?? error.message;
	if (typeof error === "string") return error;
	try {
		return JSON.stringify(error);
	} catch {
		return String(error);
	}
};
var loadJSZip = async () => {
	const mod = await import("jszip");
	if (typeof mod === "function") return mod;
	if (typeof mod?.default === "function") return mod.default;
	if (typeof mod?.default?.default === "function") return mod.default.default;
	throw new Error("Failed to load jszip module.");
};
var viteZip = (customConfig = {}) => {
	if (customConfig.folderPath !== void 0 && customConfig.folderPath.trim() === "") throw new Error("config.folderPath must be a non-empty string.");
	if (customConfig.outPath !== void 0 && customConfig.outPath.trim() === "") throw new Error("config.outPath must be a non-empty string.");
	const enabled = customConfig.enabled ?? true;
	const deleteFolder = Boolean(customConfig.deleteFolder);
	const withoutMainFolder = Boolean(customConfig.withoutMainFolder);
	let pluginLogger = console;
	let resolvedRoot = process.cwd();
	let resolvedOutDir = "dist";
	let shouldWrite = true;
	const makeZip = async () => {
		const folderPath = customConfig.folderPath !== void 0 ? path.resolve(resolvedRoot, customConfig.folderPath) : path.resolve(resolvedRoot, resolvedOutDir);
		const outPath = customConfig.outPath !== void 0 ? path.resolve(resolvedRoot, customConfig.outPath) : path.resolve(resolvedRoot);
		const zipName = customConfig.zipName?.trim() || `${path.basename(folderPath) || "archive"}.zip`;
		const zipFilePath = path.resolve(outPath, zipName);
		const zipOutputDir = path.dirname(zipFilePath);
		const tempZipPath = path.join(zipOutputDir, `.${path.basename(zipFilePath)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
		let folderStat;
		try {
			folderStat = await fs.promises.stat(folderPath);
		} catch {
			throw new Error(`Source folder does not exist: ${folderPath}`);
		}
		if (!folderStat.isDirectory()) throw new Error(`Source path is not a directory: ${folderPath}`);
		if (deleteFolder && isPathInside(folderPath, zipFilePath)) throw new Error(`Cannot delete folder "${folderPath}" because output zip "${zipFilePath}" is inside it.`);
		const zip = new (await (loadJSZip()))();
		const skipTargets = /* @__PURE__ */ new Set([normalizeForCompare(zipFilePath), normalizeForCompare(tempZipPath)]);
		const addDirToZip = async (dirPath, zipPrefix = "", depth = 0) => {
			const entries = (await fs.promises.readdir(dirPath)).sort();
			let currentPrefix = zipPrefix;
			if (!withoutMainFolder || depth !== 0) currentPrefix += `${path.basename(dirPath)}${ZIP_PATH_SEP}`;
			let addedEntries = 0;
			for (const entryName of entries) {
				const fullPath = path.join(dirPath, entryName);
				if (skipTargets.has(normalizeForCompare(fullPath))) continue;
				const entryStat = await fs.promises.lstat(fullPath);
				if (entryStat.isSymbolicLink()) {
					pluginLogger.warn(`[vite-plugin-zip-file] - skip symbolic link: ${fullPath}`);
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
			if (addedEntries === 0 && currentPrefix) zip.folder(currentPrefix);
		};
		await addDirToZip(folderPath, "", 0);
		await fs.promises.mkdir(zipOutputDir, { recursive: true });
		try {
			const zipStream = zip.generateNodeStream({
				type: "nodebuffer",
				compression: "DEFLATE",
				compressionOptions: { level: 9 }
			});
			await pipeline(zipStream, fs.createWriteStream(tempZipPath));
			await fs.promises.rename(tempZipPath, zipFilePath);
		} catch (error) {
			await fs.promises.rm(tempZipPath, { force: true }).catch(() => {});
			throw error;
		}
		if (deleteFolder) await fs.promises.rm(folderPath, {
			recursive: true,
			force: true
		});
		return zipName;
	};
	return {
		name: "vite-plugin-zip-file",
		apply: "build",
		enforce: "post",
		configResolved(config) {
			if (config?.logger) pluginLogger = config.logger;
			if (config?.root) resolvedRoot = config.root;
			if (config?.build?.outDir) resolvedOutDir = config.build.outDir;
			shouldWrite = config?.build?.write !== false;
		},
		async closeBundle(error) {
			if (error || !enabled || !shouldWrite) return;
			try {
				const zipFileName = await makeZip();
				pluginLogger.info(`\n✨ [vite-plugin-zip-file] - zip folder successfully: ${zipFileName} \n`);
			} catch (err) {
				pluginLogger.error(formatError(err));
				pluginLogger.error("\n❌ [vite-plugin-zip-file] - zip folder failed. \n");
				throw err;
			}
		}
	};
};
export { viteZip };
