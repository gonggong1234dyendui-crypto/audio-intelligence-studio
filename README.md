# Audio Intelligence

Audio Intelligence is a browser-based workstation for analyzing a microphone, a local audio file or the included two-reader reference recording. The signal processor and speech models run on your device. The site has no account system, API keys or inference server. [Open the workstation](https://gonggong1234dyendui-crypto.github.io/audio-intelligence-studio/)

## Start a session

1. Choose a processing profile and an inference backend. English is the default recognition language. Auto Detect runs Whisper's language step on the audio.
2. Enable automatic model downloads or open **Manage models** to install individual packs. Wait for **Ready** before starting a session that needs speech analysis. Signal measurements work immediately. A model request can be retried without restarting the application.
3. Choose **Try reference audio**, or enter the workstation and confirm participant consent to use the microphone or import a file. Starting the workstation alone leaves the microphone off. Pausing microphone analysis releases the track. Resuming requests the device again.
4. Read the signal monitor and transcript during analysis. After stopping, allow the pending inference windows to finish. Open **Session review** for activity intervals, speaker corrections, post-session processing and export. Transcript timestamps open their interval in the timeline.

## Processing profiles

| Profile | Recognition model | Speaker analysis | Model cache |
| --- | --- | --- | ---: |
| Efficiency | Whisper Tiny, 8-bit | Pyannote Segmentation 3.0 and WeSpeaker ResNet34-LM | 76.14 MB |
| Maximum performance | Whisper Base, FP32 encoder and Q4 decoder | The same segmentation and embedding networks | 241.36 MB |

Sizes use decimal MB. The two profiles share the speaker models. The optional Conv-TasNet pack adds 20.17 MB. Installing all five packs uses about 305.14 MB of model file storage. Allow additional space for the application, roughly 22.5 MB of inference runtime, browser cache metadata, decompression and temporary copies. Working memory during inference can substantially exceed model download size. See the model manager for current browser quota and the exact revision of each file pack.

Both profiles work with the **WASM** CPU backend. **Auto** and **WebGPU** try an available adapter for compatible packs. Tiny recognition uses WASM because its tested 8-bit GPU path produced incorrect text. GPU initialization and execution errors retry the job on CPU. The runtime enables WASM threading when it has shared memory and cross-origin isolation. Ordinary GitHub Pages sessions use single-thread WASM. Model files and the inference runtime are served from the site. The model manager can retry a pinned Hugging Face source and verifies identical SHA-256 content before caching.

## Results and limitations

- The oscilloscope, FFT spectrum, spectrogram, RMS, peak and clipping indicators use actual samples. Level is measured relative to digital full scale. Pitch, noise floor, signal-to-noise ratio and voice activity are estimates.
- Speaker numbers belong to the current session. Overlap duration and estimated speaker count describe voices heard in the input. The segmentation model can represent two simultaneous speakers and three local speaker slots in a window. A third simultaneous voice can be missed. An unassigned segment remains available for manual review.
- During live capture the app marks overlap and transcribes the mixture. For an experimental two-source pass, install Conv-TasNet manually, select Maximum performance, open Session review, enable separated-source transcription, and analyze retained or imported audio. Each source label applies to its interval. The separator may drop words, leak voices or swap assignments. Confidence is omitted when ASR provides no calibrated score.
- The recognition worker emits partial text followed by a final record for each scheduled window. Session review can regenerate intervals and transcripts using the retained or imported audio. Manual edits take precedence during review.
- Use TXT, JSON, CSV, SRT, WebVTT or summary text in the export center. JSON includes intervals, assignments, transcript records and statistics. Audio export is an explicit action that produces the analysis waveform as 16 kHz mono PCM WAV.
- Browser estimates of storage space and JS heap use are labeled separately from inference timing. System CPU use, GPU load and VRAM consumption are unavailable.

## Privacy and offline use

Microphone streams, transcript text, model inputs and temporary speaker vectors stay in browser memory. Hiding the tab pauses microphone capture. Closing or refreshing discards the session. Long-term browser storage contains preferences, application assets and model packs. The recording retention option keeps audio in memory for the current session only. Importing a file makes that audio available for review. Exported files are under your control.

The production build includes a scope-limited service worker. After the application, models and required backend runtime have been loaded in this browser, an offline visit can use those resources. Browser eviction and private browsing may remove them. The model manager provides reinstall and clear-cache actions. **Clear session data** clears the current analysis. **Reset application** clears the project's local settings and caches.

## Build and maintain

Use Node.js 22.12 or later with npm. A clean production build downloads pinned, hash-verified runtime and model files. Allow about 350 MB for the generated website in addition to installed dependencies.

```sh
npm ci
npm run build
npm run preview
```

For development, run `npm run prepare:models` once, then `npm run dev`. Model weights are generated build assets. Source revisions and file hashes are in [the model catalogue](src/ml/models.json). Update the manifest and runtime hashes together after verifying transcription, fallback, file integrity, licence terms and memory use on both CPU and GPU. Bump the package and visible version. The production build creates a content-versioned offline shell.

Push to `main` to publish through the included GitHub Actions workflow. Select **GitHub Actions** as the Pages source for a new fork. The build uses relative paths for the app, workers, WebAssembly and sample recording. GitHub Pages provides HTTPS for microphone access. [GitHub Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) · [Microphone permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) · [ONNX Runtime threading](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html)

## Product verification

The [release verification report](docs/verification.md) records the browser runs, measured results and remaining coverage. The [model report](docs/models.md) covers model selection, licenses and individual inference tests. The [audio report](docs/audio.md) describes signal processing and multi-reader experiments.

The product test opens the production build under a repository subpath, runs the sample through the UI and checks exports, offline recovery and request bodies. For a fresh Playwright environment, install the browser you intend to test.

```sh
npx playwright install chromium
node tests/product-browser.mjs --inference
```

Use `TEST_BROWSER=firefox` or `TEST_BROWSER=webkit` for other installed engines. Use `TEST_URL` to repeat the suite against a published build. Test results and screenshots are written to `.qa/`. The Windows Chromium test uses Edge if installed.

## Licensing

The original application code and illustration are MIT licensed. The model files retain their individual licenses. The reference recording is an attributed adaptation of LibriSpeech under CC BY 4.0. [Application license](LICENSE) · [Sample credits](public/samples/CREDITS.txt) · [Third-party notices](docs/notices.md) · [Model attribution](docs/model-licenses/ATTRIBUTION.md)
