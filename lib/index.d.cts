import type { Plugin } from 'vite' with { 'resolution-mode': 'import' };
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
export declare const viteZip: (customConfig?: ViteZipConfig) => Plugin;
