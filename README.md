# AI Shoes

A one-button museum exhibit for the Bloomfield Science Museum Jerusalem. Visitors describe an imaginary pair of shoes into a microphone and see the result on screen. The exhibit displays Hebrew, Arabic, and English together and saves creations in a local gallery.

The current mock runs entirely on the exhibit computer. It records real microphone audio, checks for audible input, simulates processing, and returns the supplied unicorn shoes. Audio stays in memory. Language recognition and image generation are future provider integrations.

## Run on Linux Mint

1. Install Node.js 22 or newer with npm, and install a desktop copy of Google Chrome or Chromium. Check your installation with `node --version` and `npm --version`. [Node.js downloads](https://nodejs.org/en/download)
2. Clone the GitHub repository onto the exhibit computer and open a terminal in the cloned folder. The app has no npm dependencies. Fonts and images are included in the repository.
3. Connect the microphone and choose it as the default input in Mint’s sound settings. Use the input level meter to confirm that it picks up speech.
4. From the project folder, run:

   ```sh
   npm start
   ```

5. Open [http://127.0.0.1:4173](http://127.0.0.1:4173) on the same computer in Chrome or Chromium. Press **1**, allow microphone access, and start speaking when the recording indicator appears.

A successful session records for 10 seconds by default, simulates processing for four seconds, and saves the result as a PNG. The app works offline once Node.js, the browser, and the project files are installed.

## Fullscreen kiosk

1. Connect the Arduino Pro Micro and set its button to send the **1** key. One key tap per press works, as does sending key-down on press and key-up on release.
2. Run `npm run setup`. This opens a standard browser window using the dedicated kiosk profile. Press **1**, grant microphone access, and complete a test recording. Close the setup window and wait for the command to exit.
3. Run `npm run kiosk` from a terminal in the Mint desktop session. It starts the local server and opens the exhibit fullscreen using the same browser profile. To stop it, return to that terminal and press **Ctrl+C**.

The launcher looks for `google-chrome` on Linux. For Chromium, run the following before setup and kiosk launch, using the executable path from `command -v chromium`:

```sh
export AI_SHOES_BROWSER=/usr/bin/chromium
```

Use the same `PORT` and `AI_SHOES_DATA_DIR` for setup and kiosk launch so the browser can reuse its microphone permission. For unattended tests, set Mint’s power management to keep the display awake.

## Test the mock

Use `npm run dev` instead of `npm start` to enable the mock outcome overrides. For a faster test cycle:

```sh
RECORDING_DURATION_SECONDS=3 MOCK_GENERATION_DELAY_SECONDS=1 npm run dev
```

Open one of these URLs on the exhibit computer and press **1**. Each scenario uses the microphone and runs through the same recording and processing screens.

| Scenario | URL |
| --- | --- |
| Automatic mock with quiet-input detection | [http://127.0.0.1:4173](http://127.0.0.1:4173) |
| Force a successful result | [http://127.0.0.1:4173/?outcome=success](http://127.0.0.1:4173/?outcome=success) |
| Force the retry screen | [http://127.0.0.1:4173/?outcome=invalid](http://127.0.0.1:4173/?outcome=invalid) |
| Force the error screen | [http://127.0.0.1:4173/?outcome=error](http://127.0.0.1:4173/?outcome=error) |

On the installed hardware, test a normal press, a held press, and a press while the app is processing. Confirm the app records only one session, returns to the welcome screen after its timeout, and keeps gallery images after a restart. Check the terminal and browser console for troubleshooting details.

## Configuration

Defaults live in [config.mjs](config.mjs). Override them with shell environment variables before starting the app.

| Setting | Default | Behavior |
| --- | --- | --- |
| `RECORDING_DURATION_SECONDS` | 10 | Time from the start of audio capture to automatic stop |
| `RESULT_TIMEOUT_SECONDS` | 30 | Time a result stays on screen |
| `INVALID_TIMEOUT_SECONDS` | 6 | Time the retry message stays on screen |
| `ERROR_TIMEOUT_SECONDS` | 5 | Time the unexpected error message stays on screen |
| `MICROPHONE_TIMEOUT_SECONDS` | 12 | Time allowed for the microphone to open |
| `GENERATION_TIMEOUT_SECONDS` | 60 | Time allowed after audio capture ends |
| `MOCK_GENERATION_DELAY_SECONDS` | 4 | Simulated processing time |
| `BUTTON_KEY` | `1` | Keyboard value sent by the physical button |
| `BUTTON_DEBOUNCE_MS` | 300 | Minimum time between button activations |
| `MAX_GALLERY_IMAGES` | 100 | Maximum number of creations kept on disk |
| `MOCK_MODE` | `true` | Enables the built-in mock providers |
| `PORT` | 4173 | Local HTTP port |

The server listens on `127.0.0.1`. By default, it saves gallery PNGs in `data/gallery` and uses `data/chrome-profile` for the kiosk browser. Set `AI_SHOES_DATA_DIR` to use a different writable directory. The gallery shows newest results first and applies retention at startup and after each save.

[.gitignore](.gitignore) keeps the default data directory, browser profile, and local environment files out of Git. If you use a custom data directory, put it outside the checkout so it stays separate from source.

## Production adapter interfaces

The service factory in [server/index.mjs](server/index.mjs) supplies the three adapters used by [server/ai.mjs](server/ai.mjs).

1. **Speech** uses `transcribe({ audio }, { signal })` and returns `{ text, language }`. A production provider should support automatic detection of Hebrew, Modern Standard Arabic, and English.
2. **Description** uses `prepare(transcript, { signal })` and returns a structured prompt or `null` for unusable input. Treat visitor speech as untrusted, remove personal information, and keep visitor descriptions separate from trusted instructions.
3. **Image** uses `generate(prompt, { signal })`. Review the full image for an all-ages museum display before returning `{ bytes, approved: true }`. The gallery accepts PNG buffers up to 8 MiB and 4096 pixels per side.

Keep credentials in the server environment and pass the cancellation signal to each provider. Wire the adapters and output review into the factory before setting `MOCK_MODE=false`.

Visitor text lives in [public/i18n.js](public/i18n.js). [public/main.js](public/main.js) manages exhibit states, and [server/gallery.mjs](server/gallery.mjs) handles disk storage and retention.
