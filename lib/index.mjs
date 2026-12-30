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
var resolveRealPath = async (targetPath) => {
	let current = path.resolve(targetPath);
	const pendingSegments = [];
	while (true) try {
		const realCurrent = await fs.promises.realpath(current);
		return pendingSegments.length > 0 ? path.join(realCurrent, ...pendingSegments.reverse()) : realCurrent;
	} catch (error) {
		const code = error?.code;
		if (code !== "ENOENT" && code !== "ENOTDIR") return path.resolve(targetPath);
		const parent = path.dirname(current);
		if (parent === current) return path.resolve(targetPath);
		pendingSegments.push(path.basename(current));
		current = parent;
	}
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
	let sawBuildStart = false;
	let buildFailed = false;
	let pendingRenders = 0;
	let bundleWritten = false;
	const makeZip = async () => {
		const folderPath = customConfig.folderPath !== void 0 ? path.resolve(resolvedRoot, customConfig.folderPath) : path.resolve(resolvedRoot, resolvedOutDir);
		const outPath = customConfig.outPath !== void 0 ? path.resolve(resolvedRoot, customConfig.outPath) : path.resolve(resolvedRoot);
		const zipName = customConfig.zipName?.trim() || `${path.basename(folderPath) || "archive"}.zip`;
		const zipFilePath = path.resolve(outPath, zipName);
		const zipOutputDir = path.dirname(zipFilePath);
		let folderStat;
		try {
			folderStat = await fs.promises.stat(folderPath);
		} catch (error) {
			if (error?.code === "ENOENT") throw new Error(`Source folder does not exist: ${folderPath}`);
			throw error;
		}
		if (!folderStat.isDirectory()) throw new Error(`Source path is not a directory: ${folderPath}`);
		const folderRealPath = await fs.promises.realpath(folderPath);
		const zipRealPath = await resolveRealPath(zipFilePath);
		if (deleteFolder && (isPathInside(folderPath, zipFilePath) || isPathInside(folderRealPath, zipRealPath))) throw new Error(`Cannot delete folder "${folderPath}" because output zip "${zipFilePath}" is inside it.`);
		const zip = new (await (loadJSZip()))();
		const normalizedZipPath = normalizeForCompare(zipFilePath);
		const normalizedZipRealPath = normalizeForCompare(zipRealPath);
		const addDirToZip = async (dirPath, dirRealPath, zipPrefix, depth, ancestorRealPaths) => {
			const entries = (await fs.promises.readdir(dirPath, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
			let currentPrefix = zipPrefix;
			if (!withoutMainFolder || depth !== 0) currentPrefix += `${path.basename(dirPath)}${ZIP_PATH_SEP}`;
			let addedEntries = 0;
			for (const entry of entries) {
				const entryName = entry.name;
				const fullPath = path.join(dirPath, entryName);
				const entryRealPath = path.join(dirRealPath, entryName);
				if (normalizeForCompare(fullPath) === normalizedZipPath || normalizeForCompare(entryRealPath) === normalizedZipRealPath) continue;
				if (entry.isSymbolicLink()) {
					let targetStat;
					let targetRealPath;
					try {
						[targetStat, targetRealPath] = await Promise.all([fs.promises.stat(fullPath), fs.promises.realpath(fullPath)]);
					} catch {
						pluginLogger.warn(`[vite-plugin-zip-file] - skip broken symbolic link: ${fullPath}`);
						continue;
					}
					const normalizedTargetRealPath = normalizeForCompare(targetRealPath);
					if (normalizedTargetRealPath === normalizedZipRealPath) continue;
					if (targetStat.isDirectory()) {
						if (ancestorRealPaths.has(normalizedTargetRealPath)) {
							pluginLogger.warn(`[vite-plugin-zip-file] - skip cyclic symbolic link: ${fullPath}`);
							continue;
						}
						const nextAncestors = new Set(ancestorRealPaths);
						nextAncestors.add(normalizedTargetRealPath);
						await addDirToZip(fullPath, targetRealPath, currentPrefix, depth + 1, nextAncestors);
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
					await addDirToZip(fullPath, entryRealPath, currentPrefix, depth + 1, nextAncestors);
					addedEntries += 1;
				} else if (entry.isFile()) {
					const content = await fs.promises.readFile(fullPath);
					zip.file(`${currentPrefix}${entryName}`, content);
					addedEntries += 1;
				}
			}
			if (addedEntries === 0 && currentPrefix) zip.folder(currentPrefix);
		};
		await addDirToZip(folderPath, folderRealPath, "", 0, /* @__PURE__ */ new Set([normalizeForCompare(folderRealPath)]));
		await fs.promises.mkdir(zipOutputDir, { recursive: true });
		const tempZipPath = path.join(zipOutputDir, `.${path.basename(zipFilePath)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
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
		buildStart() {
			sawBuildStart = true;
			buildFailed = false;
			pendingRenders = 0;
			bundleWritten = false;
		},
		buildEnd(error) {
			if (error) buildFailed = true;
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
		async closeBundle(error) {
			const skippedByLifecycle = buildFailed || sawBuildStart && (!bundleWritten || pendingRenders > 0);
			sawBuildStart = false;
			buildFailed = false;
			pendingRenders = 0;
			bundleWritten = false;
			if (error || skippedByLifecycle || !enabled || !shouldWrite) return;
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
