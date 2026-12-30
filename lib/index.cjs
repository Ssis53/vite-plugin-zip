Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
// \0rolldown/runtime.js
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
	if (from && typeof from === "object" || typeof from === "function") {
		for (let key of __getOwnPropNames(from)) if (!__hasOwnProp.call(to, key) && key !== except) {
			desc = __getOwnPropDesc(from, key);
			__defProp(to, key, {
				get: desc && desc.get && !desc.configurable ? desc.get : () => from[key],
				enumerable: !desc || desc.enumerable
			});
		}
	}
	return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
	value: mod,
	enumerable: true
}) : target, mod));
let node_crypto = require("node:crypto");
let node_fs = require("node:fs");
let node_path = require("node:path");
let node_stream_promises = require("node:stream/promises");
node_fs = __toESM(node_fs, 1);
node_path = __toESM(node_path, 1);
// src/utils/index.ts
var ZIP_PATH_SEP = "/";
var normalizeForCompare = (targetPath) => {
	const resolved = node_path.default.resolve(targetPath);
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};
var resolveRealPath = async (targetPath) => {
	let current = node_path.default.resolve(targetPath);
	const pendingSegments = [];
	while (true) try {
		const realCurrent = await node_fs.default.promises.realpath(current);
		return pendingSegments.length > 0 ? node_path.default.join(realCurrent, ...pendingSegments.reverse()) : realCurrent;
	} catch (error) {
		const code = error?.code;
		if (code !== "ENOENT" && code !== "ENOTDIR") return node_path.default.resolve(targetPath);
		const parent = node_path.default.dirname(current);
		if (parent === current) return node_path.default.resolve(targetPath);
		pendingSegments.push(node_path.default.basename(current));
		current = parent;
	}
};
var isPathInside = (parentDir, targetPath) => {
	const rel = node_path.default.relative(normalizeForCompare(parentDir), normalizeForCompare(targetPath));
	return rel === "" || rel !== ".." && !rel.startsWith(`..${node_path.default.sep}`) && !node_path.default.isAbsolute(rel);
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
		const folderPath = customConfig.folderPath !== void 0 ? node_path.default.resolve(resolvedRoot, customConfig.folderPath) : node_path.default.resolve(resolvedRoot, resolvedOutDir);
		const outPath = customConfig.outPath !== void 0 ? node_path.default.resolve(resolvedRoot, customConfig.outPath) : node_path.default.resolve(resolvedRoot);
		const zipName = customConfig.zipName?.trim() || `${node_path.default.basename(folderPath) || "archive"}.zip`;
		const zipFilePath = node_path.default.resolve(outPath, zipName);
		const zipOutputDir = node_path.default.dirname(zipFilePath);
		let folderStat;
		try {
			folderStat = await node_fs.default.promises.stat(folderPath);
		} catch (error) {
			if (error?.code === "ENOENT") throw new Error(`Source folder does not exist: ${folderPath}`);
			throw error;
		}
		if (!folderStat.isDirectory()) throw new Error(`Source path is not a directory: ${folderPath}`);
		const folderRealPath = await node_fs.default.promises.realpath(folderPath);
		const zipRealPath = await resolveRealPath(zipFilePath);
		if (deleteFolder && (isPathInside(folderPath, zipFilePath) || isPathInside(folderRealPath, zipRealPath))) throw new Error(`Cannot delete folder "${folderPath}" because output zip "${zipFilePath}" is inside it.`);
		const zip = new (await (loadJSZip()))();
		const normalizedZipPath = normalizeForCompare(zipFilePath);
		const normalizedZipRealPath = normalizeForCompare(zipRealPath);
		const addDirToZip = async (dirPath, dirRealPath, zipPrefix, depth, ancestorRealPaths) => {
			const entries = (await node_fs.default.promises.readdir(dirPath, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
			let currentPrefix = zipPrefix;
			if (!withoutMainFolder || depth !== 0) currentPrefix += `${node_path.default.basename(dirPath)}${ZIP_PATH_SEP}`;
			let addedEntries = 0;
			for (const entry of entries) {
				const entryName = entry.name;
				const fullPath = node_path.default.join(dirPath, entryName);
				const entryRealPath = node_path.default.join(dirRealPath, entryName);
				if (normalizeForCompare(fullPath) === normalizedZipPath || normalizeForCompare(entryRealPath) === normalizedZipRealPath) continue;
				if (entry.isSymbolicLink()) {
					let targetStat;
					let targetRealPath;
					try {
						[targetStat, targetRealPath] = await Promise.all([node_fs.default.promises.stat(fullPath), node_fs.default.promises.realpath(fullPath)]);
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
						const content = await node_fs.default.promises.readFile(fullPath);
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
					const content = await node_fs.default.promises.readFile(fullPath);
					zip.file(`${currentPrefix}${entryName}`, content);
					addedEntries += 1;
				}
			}
			if (addedEntries === 0 && currentPrefix) zip.folder(currentPrefix);
		};
		await addDirToZip(folderPath, folderRealPath, "", 0, /* @__PURE__ */ new Set([normalizeForCompare(folderRealPath)]));
		await node_fs.default.promises.mkdir(zipOutputDir, { recursive: true });
		const tempZipPath = node_path.default.join(zipOutputDir, `.${node_path.default.basename(zipFilePath)}.${process.pid}.${(0, node_crypto.randomBytes)(6).toString("hex")}.tmp`);
		try {
			const zipStream = zip.generateNodeStream({
				type: "nodebuffer",
				compression: "DEFLATE",
				compressionOptions: { level: 9 }
			});
			await (0, node_stream_promises.pipeline)(zipStream, node_fs.default.createWriteStream(tempZipPath));
			await node_fs.default.promises.rename(tempZipPath, zipFilePath);
		} catch (error) {
			await node_fs.default.promises.rm(tempZipPath, { force: true }).catch(() => {});
			throw error;
		}
		if (deleteFolder) await node_fs.default.promises.rm(folderPath, {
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
exports.viteZip = viteZip;
