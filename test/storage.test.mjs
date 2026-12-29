import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openGallery, saveRejectedImage } from '../server/gallery.mjs';
import { createLogger, timestamp } from '../server/log.mjs';

async function temporaryDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ai-shoes-storage-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('gallery names use the local session start and preserve older files and collisions', async t => {
  const directory = await temporaryDirectory(t);
  const time = new Date(2026, 11, 29, 9, 8, 7, 456).getTime();
  const stamp = '2026-12-29-09-08-07';
  assert.equal(timestamp(time), stamp);
  const png = await readFile(new URL('../assets/unicorn-example-shoes.png', import.meta.url));
  // A one-pixel JPEG fixture.
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==', 'base64');
  const old = `${time - 5000}-12345678-1234-1234-1234-123456789abc.jpg`;
  await writeFile(join(directory, old), jpeg);
  const gallery = await openGallery(directory, 5);
  const signal = new AbortController().signal;
  const first = await gallery.save(jpeg, signal, time);
  const second = await gallery.save(png, signal, time);
  assert.equal(first.url, `/gallery/${stamp}.jpeg`);
  assert.equal(second.url, `/gallery/${stamp}-2.png`);
  assert.deepEqual(gallery.list().map(entry => entry.url), [second.url, first.url, `/gallery/${old}`]);
  const restarted = await openGallery(directory, 2);
  assert.deepEqual(restarted.list(), [second, first]);
  assert.deepEqual(await readFile(restarted.pathFor(`${stamp}.jpeg`)), jpeg);
  assert.deepEqual(await readdir(directory), [`${stamp}-2.png`, `${stamp}.jpeg`]);
});

test('rejected images stay private and keep their session names across repeated saves', async t => {
  const directory = await temporaryDirectory(t);
  const gallery = await openGallery(join(directory, 'gallery'), 1);
  const rejected = join(directory, 'rejected-images');
  const png = await readFile(new URL('../assets/unicorn-example-shoes.png', import.meta.url));
  const time = new Date(2026, 11, 29, 15, 57, 22).getTime();
  const signal = new AbortController().signal;
  const names = await Promise.all([
    saveRejectedImage(rejected, png, signal, time),
    saveRejectedImage(rejected, png, signal, time),
  ]);
  assert.deepEqual(names.sort(), ['2026-12-29-15-57-22-2.png', '2026-12-29-15-57-22.png']);
  assert.deepEqual((await readdir(rejected)).sort(), names);
  assert.deepEqual(await readFile(join(rejected, names[0])), png);
  assert.equal((await stat(rejected)).mode & 0o077, 0);
  assert.equal((await stat(join(rejected, names[0]))).mode & 0o077, 0);
  assert.deepEqual(gallery.list(), []);
  assert.equal(gallery.pathFor(names[0]), null);
});

test('the session separator stays with its timestamped entry during rotation', async t => {
  const directory = await temporaryDirectory(t);
  const time = new Date(2026, 11, 29, 9, 8, 7).getTime();
  const log = createLogger(directory, 80);
  await log('Session ended.', time);
  await log('Session started.', time, { separator: true });
  assert.equal(await readFile(join(directory, 'log_1.txt'), 'utf8'),
    '2026-12-29-09-08-07: Session ended.\n');
  assert.equal(await readFile(join(directory, 'log.txt'), 'utf8'),
    '-------------------------\n2026-12-29-09-08-07: Session started.\n');
});

test('logs count UTF-8 bytes, rotate in order and keep ten files across restarts', async t => {
  const directory = await temporaryDirectory(t);
  const time = new Date(2026, 11, 29, 9, 8, 7).getTime();
  const log = createLogger(directory, 68);
  await Promise.all(Array.from({ length: 12 }, (_, index) =>
    log(`Recognized text: נעליים\nأحذية ${index}`, time)));
  await createLogger(directory, 68)('Recognized text: נעליים\nأحذية 12', time);
  assert.equal((await readdir(directory)).length, 10);
  for (let index = 0; index < 10; index++) {
    const file = join(directory, index ? `log_${index}.txt` : 'log.txt');
    assert.ok((await stat(file)).size <= 68);
    assert.equal(await readFile(file, 'utf8'),
      `2026-12-29-09-08-07: Recognized text: נעליים أحذية ${12 - index}\n`);
  }
});
