import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const IMAGE_NAME = /^(\d{13})-[0-9a-f-]{36}\.png$/;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex');
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function hasPngHeader(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    return false;
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 && width <= 4096 && height <= 4096;
}

async function looksLikePng(path) {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    if (size < 45 || size > MAX_IMAGE_BYTES) return false;

    const header = Buffer.alloc(33);
    const end = Buffer.alloc(PNG_END.length);
    await file.read(header, 0, header.length, 0);
    await file.read(end, 0, end.length, size - end.length);
    return hasPngHeader(header) && end.equals(PNG_END);
  } finally {
    await file.close();
  }
}

function entryFor(name) {
  const id = name.slice(0, -4);
  return { id, url: `/gallery/${name}` };
}

export async function openGallery(directory, limit) {
  await mkdir(directory, { recursive: true });

  async function remove(name) {
    try {
      await unlink(join(directory, name));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  let entries = [];
  const files = await readdir(directory, { withFileTypes: true });
  for (const file of files) {
    if (!file.isFile()) continue;
    if (IMAGE_NAME.test(file.name.slice(0, -4)) && file.name.endsWith('.tmp')) {
      await remove(file.name);
    }
    if (!IMAGE_NAME.test(file.name)) continue;

    try {
      if (await looksLikePng(join(directory, file.name))) entries.push(file.name);
      else await remove(file.name);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  entries.sort().reverse();

  async function enforceLimit() {
    for (const name of entries.slice(limit)) await remove(name);
    entries = entries.slice(0, limit);
  }

  await enforceLimit();
  let lastTimestamp = Number(entries[0]?.slice(0, 13)) || 0;
  let writes = Promise.resolve();

  return {
    list: () => entries.slice(0, limit).map(entryFor),

    pathFor(name) {
      if (IMAGE_NAME.test(name) && entries.includes(name)) return join(directory, name);
      return null;
    },

    save(bytes, signal) {
      const write = writes.then(async () => {
        signal.throwIfAborted();
        if (!Buffer.isBuffer(bytes) || bytes.length > MAX_IMAGE_BYTES ||
            !hasPngHeader(bytes) || !bytes.subarray(-PNG_END.length).equals(PNG_END)) {
          throw new Error('Image service returned an unsupported image');
        }

        lastTimestamp = Math.max(Date.now(), lastTimestamp + 1);
        const name = `${lastTimestamp}-${randomUUID()}.png`;
        const pending = `${name}.tmp`;
        try {
          await writeFile(join(directory, pending), bytes, { flag: 'wx', signal });
          signal.throwIfAborted();
          await rename(join(directory, pending), join(directory, name));
          if (signal.aborted) {
            await remove(name);
            signal.throwIfAborted();
          }
        } finally {
          await remove(pending);
        }

        entries.unshift(name);
        await enforceLimit();
        return entryFor(name);
      });
      writes = write.catch(() => {});
      return write;
    },
  };
}
