# AI Shoes

A one-button museum exhibit for the Bloomfield Science Museum Jerusalem. Visitors describe an imaginary pair of shoes into a microphone and see the result on screen. The exhibit displays Hebrew, Arabic, and English together and saves creations in a local gallery.

The current mock runs entirely on the exhibit computer. It records real microphone audio, checks for audible input, simulates processing, and returns the supplied unicorn shoes. Audio stays in memory. Language recognition and image generation are future provider integrations.

## Set up on Linux Mint

Run these commands from a terminal on the exhibit computer while it has internet access. Once setup is complete, the mock works offline.

### 1. Install Chromium and the command-line tools

```bash
sudo apt update
sudo apt install git curl ca-certificates chromium
```

### 2. Install Node.js and npm

If `node --version` already shows version 22 or newer and `npm --version` works, continue to step 3. Otherwise, install Node.js 24 with nvm. [Node.js installation instructions](https://nodejs.org/en/download?lang=node%2Cphp)

```bash
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.7/install.sh | bash
. "$HOME/.nvm/nvm.sh"
nvm install 24
nvm alias default 24
node --version
npm --version
```

### 3. Clone AI Shoes

```bash
git clone https://github.com/amitaibenshalom/AI-Shoes.git "$HOME/AI-Shoes"
cd "$HOME/AI-Shoes"
```

If the repository is already on the computer, open a terminal in that checkout and continue there. The app has zero npm dependencies and ships with its fonts and images.

### 4. Grant microphone access and test one recording

Plug in the microphone. In Mint’s **Sound** settings, select it under **Input** and speak to check the input level meter. Then run:

```bash
AI_SHOES_BROWSER="$(command -v chromium)" npm run setup
```

This opens the exhibit at [http://127.0.0.1:4173](http://127.0.0.1:4173) in a normal Chromium window using the kiosk profile. Press **1**, choose **Allow** on the microphone prompt, and speak when the countdown starts. The mock records for 10 seconds, simulates processing for four seconds, then displays and saves the example shoes. Close the setup window and wait for the terminal prompt to return.

### 5. Run fullscreen

```bash
cd "$HOME/AI-Shoes"
AI_SHOES_BROWSER="$(command -v chromium)" npm run kiosk
```

The exhibit opens fullscreen using the same microphone permission. Press **1** on the keyboard or use the Arduino Pro Micro button configured to send **1**. A tap per press works, as does sending key-down on press and key-up on release. To stop the kiosk, switch back to the launching terminal and press **Ctrl+C**. Later launches start at step 5.

The commands above select Chromium explicitly. With Google Chrome installed as `google-chrome`, you can run `npm run setup` and `npm run kiosk` directly. Keep the browser choice, `PORT`, and `AI_SHOES_DATA_DIR` consistent between setup and kiosk launches. Set Mint’s power management to keep the display awake during unattended tests.

### Run in a regular browser window

With the kiosk stopped, run `npm start` from the project folder. Open [http://127.0.0.1:4173](http://127.0.0.1:4173) in your browser, press **1**, and grant microphone access for that browser profile if prompted. Press **Ctrl+C** in the terminal to stop the server.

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
