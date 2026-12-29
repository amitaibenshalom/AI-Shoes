import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { startServer } from '../server/index.mjs';

const defaultBrowser = { darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' };
const executable = process.env.AI_SHOES_BROWSER || defaultBrowser[process.platform] || 'google-chrome';
let server;

try {
  const exhibit = await startServer();
  server = exhibit.server;
  const profile = join(exhibit.dataDirectory, 'chrome-profile');
  await mkdir(profile, { recursive: true });

  const args = [
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    ...(process.argv.includes('--kiosk') ? ['--kiosk'] : []),
    exhibit.url,
  ];
  const browserEnv = { ...process.env };
  delete browserEnv.OPENAI_API_KEY;
  const browser = spawn(executable, args, { stdio: 'ignore', env: browserEnv });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      browser.kill();
      server.close();
    });
  }
  await new Promise((done, fail) => {
    browser.once('error', fail);
    browser.once('exit', code => {
      if (code) fail(new Error(`Browser exited with status ${code}`));
      else done();
    });
  });
} catch (error) {
  console.error('[AI Shoes] Unable to launch browser.', error.message);
  process.exitCode = 1;
} finally {
  server?.close();
}
