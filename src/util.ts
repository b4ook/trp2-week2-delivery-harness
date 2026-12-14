import { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";

export function appendJSONL(path: string, obj: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(obj) + "\n");
}
export function readJSON<T>(path: string, dflt: T): T {
  try { return JSON.parse(readFileSync(path, "utf8")) as T; } catch { return dflt; }
}
export function writeJSON(path: string, obj: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2));
  renameSync(tmp, path);
}
export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const exists = existsSync;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
