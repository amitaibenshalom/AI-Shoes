# AI Shoes

A one-button museum exhibit for the Bloomfield Science Museum Jerusalem. Visitors describe an imaginary pair of shoes into a microphone and see the result on screen. The exhibit displays Hebrew, Arabic, and English together and saves creations in a local gallery.

The local server uses OpenAI for speech recognition, description validation, image generation, and safety checks. An offline mock mode uses the provided unicorn shoes for testing. Recordings stay in memory. The server saves approved images in the gallery, stores rejected images separately, and keeps recognized text in a private rotating session log.

## Set up on Linux Mint

Run these commands from a terminal on the exhibit computer. OpenAI mode requires internet access. The mock works offline once setup is complete.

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

### 4. Set the OpenAI API key

In the project folder, create the private configuration file if it is missing, then open it in a text editor.

```bash
test -f .env || install -m 600 .env.example .env
nano .env
```

Paste your key immediately after `OPENAI_API_KEY=` and save with **Ctrl+O**, **Enter**, then **Ctrl+X**. Keep the key in `.env`, which Git ignores. The server reads this file on startup. Restart the app after changing it.

- **OpenAI mode** starts automatically with a filled key. Each successful session uses the OpenAI API and can incur charges. For an installation that requires OpenAI, set `MOCK_MODE=false` so a missing key stops startup.
- **Offline mock** starts with a blank key. Set `MOCK_MODE=true` to force the mock even with a key present. A shell variable overrides the same setting in `.env`.

### 5. Grant microphone access and test one recording

Plug in the microphone. In Mint’s **Sound** settings, select it under **Input** and speak to check the input level meter. Then run:

```bash
AI_SHOES_BROWSER="$(command -v chromium)" npm run setup
```

This opens the exhibit at [http://127.0.0.1:4173](http://127.0.0.1:4173) in a normal Chromium window using the kiosk profile. Check the terminal for **OpenAI** or **Offline mock**. Press **1**, choose **Allow** on the microphone prompt, and speak when the countdown starts. The app records for 10 seconds, then creates the shoes. The mock shows the example after four seconds. Close the setup window and wait for the terminal prompt to return.

### 6. Run fullscreen

```bash
cd "$HOME/AI-Shoes"
AI_SHOES_BROWSER="$(command -v chromium)" npm run kiosk
```

The exhibit opens fullscreen using the same microphone permission. Press **1** on the keyboard or use the Arduino Pro Micro button configured to send **1**. A tap per press works, as does sending key-down on press and key-up on release. To stop the kiosk, switch back to the launching terminal and press **Ctrl+C**. Later launches start at step 6.

The commands above select Chromium explicitly. With Google Chrome installed as `google-chrome`, you can run `npm run setup` and `npm run kiosk` directly. Keep the browser choice, `PORT`, and `AI_SHOES_DATA_DIR` consistent between setup and kiosk launches. Set Mint’s power management to keep the display awake during unattended tests.

### Run in a regular browser window

With the kiosk stopped, run `npm start` from the project folder. Open [http://127.0.0.1:4173](http://127.0.0.1:4173) in your browser, press **1**, and grant microphone access for that browser profile if prompted. Press **Ctrl+C** in the terminal to stop the server.

## Test the mock

Use `MOCK_MODE=true npm run dev` to enable mock outcome overrides without making API calls. For a faster test cycle:

```sh
MOCK_MODE=true RECORDING_DURATION_SECONDS=3 MOCK_GENERATION_DELAY_SECONDS=1 npm run dev
```

Open one of these URLs on the exhibit computer and press **1**. Each scenario uses the microphone and runs through the same recording and processing screens.

| Scenario | URL |
| --- | --- |
| Automatic mock with quiet-input detection | [http://127.0.0.1:4173](http://127.0.0.1:4173) |
| Force a successful result | [http://127.0.0.1:4173/?outcome=success](http://127.0.0.1:4173/?outcome=success) |
| Force the retry screen | [http://127.0.0.1:4173/?outcome=invalid](http://127.0.0.1:4173/?outcome=invalid) |
| Force the family-friendly retry screen | [http://127.0.0.1:4173/?outcome=inappropriate](http://127.0.0.1:4173/?outcome=inappropriate) |
| Force the incomplete-image retry screen | [http://127.0.0.1:4173/?outcome=incomplete](http://127.0.0.1:4173/?outcome=incomplete) |
| Force the error screen | [http://127.0.0.1:4173/?outcome=error](http://127.0.0.1:4173/?outcome=error) |

On the installed hardware, test a normal press, a held press, and a press while the app is processing. Confirm the app records only one session, returns to the welcome screen after its timeout, and keeps gallery images after a restart. Check the terminal and browser console for troubleshooting details.

Run `npm test` for automated checks of OpenAI requests, key isolation, content approval, gallery storage, and log rotation using simulated responses.

## Configuration

Defaults live in [config.mjs](config.mjs). Override them in `.env` or with shell environment variables before starting the app.

Edit `DISPLAY_POLICY` at the top of [config.mjs](config.mjs) to adjust the all-ages rules shared by description validation and visual review. Both checks require a specific safety concern in context. Edit `SYSTEM_PROMPTS` for the instructions at each stage, including image generation. Restart the server to apply prompt changes.

| Setting | Default | Behavior |
| --- | --- | --- |
| `RECORDING_DURATION_SECONDS` | 10 | Time from the start of audio capture to automatic stop |
| `RESULT_TIMEOUT_SECONDS` | 30 | Time a result stays on screen |
| `INVALID_TIMEOUT_SECONDS` | 6 | Time a retry message stays on screen |
| `ERROR_TIMEOUT_SECONDS` | 5 | Time the unexpected error message stays on screen |
| `MICROPHONE_TIMEOUT_SECONDS` | 12 | Time allowed for the microphone to open |
| `GENERATION_TIMEOUT_SECONDS` | 60 | Time allowed after audio capture ends |
| `MOCK_GENERATION_DELAY_SECONDS` | 4 | Simulated processing time |
| `BUTTON_KEY` | `1` | Keyboard value sent by the physical button |
| `BUTTON_DEBOUNCE_MS` | 300 | Minimum time between button activations |
| `MAX_GALLERY_IMAGES` | 100 | Maximum number of approved creations kept in the gallery |
| `MOCK_MODE` | Automatic | `true` forces offline mode and `false` requires a key |
| `TRANSCRIPTION_MODEL` | `gpt-transcribe` | Multilingual speech recognition |
| `VALIDATION_MODEL` | `gpt-5.4-nano` | Description validation, prompt preparation, and image review |
| `MODERATION_MODEL` | `omni-moderation-latest` | Text and image safety checks |
| `IMAGE_MODEL` | `gpt-image-2.5-flare` | Image generation |
| `IMAGE_QUALITY` | `low` | Rendering quality. Options include `medium`, `high`, `xhigh`, `max`, and `auto` |
| `IMAGE_COMPLEXITY` | `low` | Planning effort for GPT Image 2.6 models only. Options are `low`, `medium`, and `high` |
| `IMAGE_SIZE` | `1024x1024` | Output dimensions. Other examples include `1536x1024` and `1024x1536` |
| `PORT` | 4173 | Local HTTP port |

The server listens on `127.0.0.1`. By default, it saves gallery JPEGs and PNGs in `data/gallery` and uses `data/chrome-profile` for the kiosk browser. Set `AI_SHOES_DATA_DIR` in the shell to use a different writable directory. The gallery shows newest results first and applies retention at startup and after each save.

[.gitignore](.gitignore) keeps the default data directory, logs, browser profile, and local environment files out of Git. If you use a custom data directory, put it outside the checkout so it stays separate from source.

## Gallery filenames and session logs

Each new image uses the exhibit computer’s local time when the visitor pressed the button. For example, a session that starts at 14:32:05 saves `2026-12-29-14-32-05.jpeg` in OpenAI mode or `2026-12-29-14-32-05.png` in mock mode. A second creation in the same second gets a `-2` suffix to prevent overwriting. The gallery also reads the older timestamp-and-ID filenames.

If moderation or visual review rejects a generated image, the server saves it in `data/rejected-images/` and records the filename in the session log. The visual reviewer gives a short reason in the same API call as its verdict. The log distinguishes a rejection from a refusal to give a verdict. With `AI_SHOES_DATA_DIR` set, the archive lives in that directory’s `rejected-images/` folder. The archive is private to the server account, outside the web server’s public routes, and exempt from gallery retention. When a description fails validation or the provider blocks generation, there is no image to archive.

The active log is `logs/log.txt` in the project folder. With `AI_SHOES_DATA_DIR` set, it lives in that directory’s `logs/` folder. Each file holds up to 10 MiB. At rotation, the previous file becomes `log_1.txt`, the oldest becomes `log_9.txt`, and the next rotation replaces it. New logs are readable only by the account running the server.

Each session starts with a line of 25 dashes. Every log entry begins with `YYYY-MM-DD-hh-mm-ss: ` in local time. The log records session start and end, recognized text or silence, the validation decision and rejection reason, image generation time, review, saved filename, and errors. The start time comes from the button press and reaches the server with the recording or capture failure. Generation time measures the image request separately from the safety review. Mock sessions use simulated text. The validation model supplies the reason in its existing response, so logging adds no OpenAI requests.

To follow the log during a test, run `tail -F logs/log.txt` from the project folder. The log contains visitor speech in text form. Keep access restricted to exhibit staff.

## OpenAI processing

The local server sends audible recordings to OpenAI with Hebrew, Arabic, and English language hints. The validation model treats speech as untrusted input, checks for a meaningful shoe idea, and extracts a short visual description. Text moderation runs in parallel. A rejected idea returns the visitor to the retry screen. [Speech recognition](https://developers.openai.com/api/docs/guides/speech-to-text) · [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

The image model produces one low-quality JPEG for speed. The server checks the returned image with both moderation and a visual review. Approved images receive a gallery URL. A provider content block or a safety rejection shows the heart screen with “Try an idea for all ages!” An incomplete pair or a reviewer refusal shows “We couldn’t finish your shoes.” Both screens allow an immediate retry. The rejection reason stays in the session log. [Image generation](https://developers.openai.com/api/reference/resources/images/methods/generate) · [Moderation](https://developers.openai.com/api/docs/guides/moderation)

For unexpected errors, check the terminal for the failed endpoint and HTTP status. A 401 indicates an authentication issue. A 403 or model access error calls for checking the API project's model permissions and organization verification. A 429 calls for checking usage limits and billing. The kiosk returns to welcome automatically. [Image model access](https://developers.openai.com/api/docs/guides/image-generation)

The OpenAI adapters live in [server/openai.mjs](server/openai.mjs). [server/ai.mjs](server/ai.mjs) runs the shared pipeline and provides the offline mock. Visitor text lives in [public/i18n.js](public/i18n.js). [public/main.js](public/main.js) manages exhibit states, and [server/gallery.mjs](server/gallery.mjs) handles disk storage and retention.
