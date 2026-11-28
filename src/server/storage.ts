import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Uploaded files live in one folder on disk, set by STORAGE_DIR. A file's place in that
// folder is a random key; nothing a person types ever becomes part of a path.

const KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/;

function root(): string {
  return path.resolve(process.env.STORAGE_DIR ?? path.join(process.cwd(), 'storage'));
}

function locate(key: string): string {
  if (!KEY.test(key)) throw new Error('bad storage key');
  return path.join(root(), key);
}

/** Saves a file under a project's folder and returns its key. */
export async function saveFile(projectId: string, bytes: Uint8Array): Promise<string> {
  const key = `${projectId}/${randomUUID()}`;
  const file = locate(key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes, { flag: 'wx' });
  return key;
}

export async function readStoredFile(key: string): Promise<Buffer> {
  return readFile(locate(key));
}

/** Removes files; one that is already gone is not an error. */
export async function removeFiles(keys: string[]): Promise<void> {
  await Promise.all(keys.map((key) => unlink(locate(key)).catch(() => undefined)));
}
