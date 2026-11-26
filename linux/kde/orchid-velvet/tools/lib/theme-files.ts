/**
 * Where the tools write: ../../theme (the KDE theme) and ../../assets (images other apps use).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const THEME_DIR = resolve(import.meta.dirname, "..", "..", "theme");
export const ASSETS_DIR = resolve(import.meta.dirname, "..", "..", "assets");

/** Write a file inside the theme folder, creating folders as needed. Returns its full path. */
export function writeThemeFile(relativePath: string, contents: string | Uint8Array): string {
  return writeFile(join(THEME_DIR, relativePath), contents);
}

/** Write a file inside the assets folder, creating folders as needed. Returns its full path. */
export function writeAssetFile(relativePath: string, contents: string | Uint8Array): string {
  return writeFile(join(ASSETS_DIR, relativePath), contents);
}

function writeFile(path: string, contents: string | Uint8Array): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
  return path;
}
