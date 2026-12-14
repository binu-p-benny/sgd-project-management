import { promises as fs } from "node:fs";
import path from "node:path";
import { get, put } from "@vercel/blob";

/**
 * Where uploaded files live. On the live site that's Vercel Blob, as private files: they have no
 * public address, and the app streams them only to signed-in staff. Without a Blob token (a
 * development machine, the tests) they go to a local folder instead, never committed.
 */
function blobEnabled(): boolean {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

function localRoot(): string {
  return path.resolve(process.env.UPLOAD_DIR ?? ".uploads");
}

function localPath(key: string): string {
  const full = path.resolve(localRoot(), key);
  if (!full.startsWith(localRoot() + path.sep)) throw new Error("Invalid storage key");
  return full;
}

export class StorageNotConfiguredError extends Error {
  constructor() {
    super("File uploads are not set up yet");
  }
}

/** True when files can be saved here — always locally, only with a Blob token in production. */
export function isStorageConfigured(): boolean {
  return blobEnabled() || process.env.NODE_ENV !== "production";
}

export async function saveFile(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  if (blobEnabled()) {
    await put(key, Buffer.from(bytes), { access: "private", contentType, addRandomSuffix: false });
    return;
  }
  if (!isStorageConfigured()) throw new StorageNotConfiguredError();
  const file = localPath(key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
}

/** The file's bytes as a stream, or null when it's gone. */
export async function readFile(key: string): Promise<ReadableStream<Uint8Array> | null> {
  if (blobEnabled()) {
    const result = await get(key, { access: "private" });
    return result && result.statusCode === 200 ? result.stream : null;
  }
  try {
    const data = await fs.readFile(localPath(key));
    return new Blob([new Uint8Array(data)]).stream();
  } catch {
    return null;
  }
}
