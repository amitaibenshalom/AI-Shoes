import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readdir, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { timestamp } from './log.mjs';

const IMAGE_NAME = /^(?:\d{13}-[0-9a-f-]{36}|\d{4}(?:-\d{2}){5}(?:-\d+)?)\.(?:png|jpg|jpeg)$/;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex');
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function validDimensions(width, height) {
  return width > 0 && height > 0 && width <= 4096 && height <= 4096;
}

function hasPngHeader(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    return false;
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return validDimensions(width, height);
}

function hasJpegHeader(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  // Skip metadata and quantization segments to find the frame dimensions.
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 2 > bytes.length || marker === 0xda || marker === 0xd9) return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      return length >= 8 && validDimensions(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3));
    }
    offset += length;
  }
  return false;
}

function detectFormat(header, end) {
  if (hasPngHeader(header) && end.equals(PNG_END)) return 'png';
  if (hasJpegHeader(header) && end.at(-2) === 0xff && end.at(-1) === 0xd9) return 'jpg';
  return null;
}

export function imageFormat(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 45 || bytes.length > MAX_IMAGE_BYTES) return null;
  return detectFormat(bytes.subarray(0, 65_536), bytes.subarray(-PNG_END.length));
}

async function looksLikeImage(path) {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    if (size < 45 || size > MAX_IMAGE_BYTES) return false;

    const header = Buffer.alloc(Math.min(size, path.endsWith('.png') ? 33 : 65_536));
    const end = Buffer.alloc(PNG_END.length);
    await file.read(header, 0, header.length, 0);
    await file.read(end, 0, end.length, size - end.length);
    const extension = extname(path);
    return detectFormat(header, end) === (extension === '.jpeg' ? 'jpg' : extension.slice(1));
  } finally {
    await file.close();
  }
}

function entryFor(name) {
  const id = name.slice(0, -extname(name).length);
  return { id, url: `/gallery/${name}` };
}

function sortKey(name) {
  if (/^\d{13}-/.test(name)) return timestamp(Number(name.slice(0, 13)));
  return name.slice(0, 19);
}

function newestFirst(a, b) {
  const timeOrder = sortKey(b).localeCompare(sortKey(a));
  if (timeOrder) return timeOrder;
  const sequence = name => Number(/-(\d+)\.[a-z]+$/.exec(name.slice(19))?.[1] ?? 1);
  return sequence(b) - sequence(a) || b.localeCompare(a);
}

async function remove(path) {
  try {
    await unlink(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function saveImage(directory, bytes, signal, startedAt, entries = []) {
  signal.throwIfAborted();
  const format = imageFormat(bytes);
  if (!format) throw new Error('Image service returned an unsupported image');

  const stamp = timestamp(startedAt);
  const extension = format === 'jpg' ? 'jpeg' : format;
  const pending = join(directory, `${Date.now()}-${randomUUID()}.${extension}.tmp`);
  try {
    await writeFile(pending, bytes, { flag: 'wx', mode: 0o600, signal });
    for (let suffix = 1; ; suffix++) {
      signal.throwIfAborted();
      const id = suffix === 1 ? stamp : `${stamp}-${suffix}`;
      if (entries.some(entry => entryFor(entry).id === id)) continue;
      const name = `${id}.${extension}`;
      const path = join(directory, name);
      try {
        // Publish atomically, including when a file from a previous run already exists.
        await link(pending, path);
      } catch (error) {
        if (error.code === 'EEXIST') continue;
        throw error;
      }
      if (signal.aborted) {
        await remove(path);
        signal.throwIfAborted();
      }
      return name;
    }
  } finally {
    await remove(pending);
  }
}

export async function saveRejectedImage(directory, bytes, signal, startedAt) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return saveImage(directory, bytes, signal, startedAt);
}

export async function openGallery(directory, limit) {
  await mkdir(directory, { recursive: true });

  let entries = [];
  const files = await readdir(directory, { withFileTypes: true });
  for (const file of files) {
    if (!file.isFile()) continue;
    if (IMAGE_NAME.test(file.name.slice(0, -4)) && file.name.endsWith('.tmp')) {
      await remove(join(directory, file.name));
    }
    if (!IMAGE_NAME.test(file.name)) continue;

    try {
      if (await looksLikeImage(join(directory, file.name))) entries.push(file.name);
      else await remove(join(directory, file.name));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  entries.sort(newestFirst);

  async function enforceLimit() {
    for (const name of entries.slice(limit)) await remove(join(directory, name));
    entries = entries.slice(0, limit);
  }

  await enforceLimit();
  let writes = Promise.resolve();

  return {
    list: () => entries.slice(0, limit).map(entryFor),

    pathFor(name) {
      if (IMAGE_NAME.test(name) && entries.includes(name)) return join(directory, name);
      return null;
    },

    save(bytes, signal, startedAt = Date.now()) {
      const write = writes.then(async () => {
        const name = await saveImage(directory, bytes, signal, startedAt, entries);
        entries.push(name);
        entries.sort(newestFirst);
        await enforceLimit();
        return entryFor(name);
      });
      writes = write.catch(() => {});
      return write;
    },
  };
}
