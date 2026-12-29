import { appendFile, mkdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';

export function timestamp(time = Date.now()) {
  const date = new Date(time);
  const fields = [
    date.getFullYear(), date.getMonth() + 1, date.getDate(),
    date.getHours(), date.getMinutes(), date.getSeconds(),
  ];
  return fields.map(value => String(value).padStart(2, '0')).join('-');
}

function logName(index) {
  return index === 0 ? 'log.txt' : `log_${index}.txt`;
}

export function createLogger(directory, maxBytes = 10 * 1024 * 1024) {
  const current = join(directory, logName(0));
  let pending = Promise.resolve();

  async function rotate() {
    for (let index = 9; index > 0; index--) {
      try {
        await rename(join(directory, logName(index - 1)), join(directory, logName(index)));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  async function append(line) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = await stat(current).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if ((file?.size ?? 0) + Buffer.byteLength(line) > maxBytes) await rotate();
    await appendFile(current, line, { mode: 0o600 });
  }

  return (message, time = Date.now(), { separator = false } = {}) => {
    // Keep untrusted speech on one line and prevent terminal or bidi control sequences.
    const text = message.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]+/g, ' ');
    const prefix = `${timestamp(time)}: `;
    const entry = Buffer.byteLength(prefix + text + '\n') <= maxBytes
      ? prefix + text + '\n' : prefix + 'Log entry too large.\n';
    // Write the separator and session start together, including at a rotation boundary.
    const block = separator ? '-------------------------\n' + entry : entry;
    pending = pending.then(() => append(block)).catch(error => {
      console.error('[AI Shoes] Could not write session log', error.code || error.name);
    });
    return pending;
  };
}
