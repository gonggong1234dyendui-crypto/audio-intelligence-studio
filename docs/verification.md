# Audio Intelligence 1.0.0 verification

Release date: December 9, 2026. The repository publishes a static HTTPS site through GitHub Actions. Core inference, signal processing and session data handling run on the client. [Production workstation](https://gonggong1234dyendui-crypto.github.io/audio-intelligence-studio/) · [Build workflow](../.github/workflows/pages.yml)

## Feature status

| Status | Scope |
| --- | --- |
| Implemented and Verified | English initialization, independent profile and backend controls, participant consent, manual and opt-in downloads, model cache detection, SHA-256 checks, source failover, updates, retry, cancel, pause/resume, deletion, browser quota handling and signal-only recovery. |
| Implemented and Verified | Waveform, spectrum, spectrogram, digital level and peak, frequency bands, estimated pitch, noise floor and SNR, clipping and quiet intervals. Audio import, the reference input, microphone capture with a browser test device, genuine pause/resume/stop, and explicit in-memory recording retention. |
| Implemented and Verified | Actual single-thread CPU-only WASM inference, isolated multithread WASM segmentation, Intel WebGPU inference, and a fresh-WASM-worker retry after GPU initialization or execution failure. English partial/final transcripts, selected language vs auto-detection, Mandarin original-language output, search, editing, review and the six export formats. |
| Implemented and Verified | Window-local speech activity and overlap, anonymous session clustering, interval-based percentages, labeled unknowns, count overrides, merge/split/reassignment APIs, speaker lanes, transcript markers, keyboard navigation, status and latency reporting. Post-session review recomputes results and preserves manual decisions. |
| Implemented but Not Fully Verified | Full-session performance on other hardware, mobile memory and thermal limits, less common browser codecs, every language in the Whisper token list, storage eviction under real OS pressure, physical microphone unplugging and multi-hour continuous microphone capture. |
| Experimental | Unique speaker estimation, overlap boundaries, assignment across short or noisy turns, noise-floor/SNR estimates, and two-source separation with independent ASR during Maximum post-session review. Accuracy varies with acoustics, voice similarity and window length. |
| Unsupported | Separating three or more simultaneous speakers, stable source identities across mixed intervals, scalar-only WebAssembly runtimes, calibrated sound pressure levels, portable CPU/GPU utilization and VRAM readings. |
| Not Implemented | A calibrated transcript-confidence score. Exported JSON stores null when the decoder supplies none. There is no generalized per-speaker live transcription of simultaneous speech. |

## Browser and device runs

Tests used a Windows workstation with an Intel Core i7-8565U, eight logical processors and integrated Intel UHD Graphics 620. Separate browser profiles were used for tests. Ordinary Pages deployment lacks cross-origin isolation. Inference uses single-thread SIMD WASM on that origin. Cross-origin-isolated multithreading was verified on a separate loopback test origin.

| Engine | Observed outcome |
| --- | --- |
| Edge 158.0.4370.61 | Public HTTPS site tested with GPU disabled. Model downloads, transcription, review, JSON export, refresh, cache reuse and an offline run passed. A separate public Maximum session loaded Base, segmentation, embedding and Conv-TasNet on Intel WebGPU and exported anonymous A/B transcripts. |
| Firefox 159.0, Windows Playwright build | Public HTTPS origin loaded, verified and ran all three Efficiency models under WASM. Fourteen seconds of audio yielded five transcript records, two estimated speakers and marked overlap. Local testing also exercised Whisper Base on CPU. |
| WebKit 27.2, Windows Playwright build | The public site processed the same file in WASM, generated five records and two speaker lanes. The portable PCM WAV reader supplied decoded audio on this port. File import, pause/resume, mobile-width layout and JSON export were exercised. |
| Codex in-app browser | Visited the repository and public workstation. The reference input began on request, kept the microphone off and produced changing dBFS measurements over HTTPS. |
| Responsive layouts | Inspected 320, 390, 1024 and 1440 CSS-pixel widths, long model revisions, keyboard focus, consent error and the active workstation. Actual iOS Safari, Android hardware and macOS Safari were unavailable. |

## Measurements

On a 3.505-second clean English reference, single-thread Edge WASM took 4.13 seconds for Tiny and 10.28 seconds for Base. Tiny recovered all eight reference words. Base substituted one spelling. Base WebGPU took 6.41 seconds on one run and 13.53 seconds on another. This small sample establishes functioning inference on the tested machine. Runtime load, window boundaries and acoustic conditions materially affect both speed and transcription. RTF is elapsed inference time divided by input duration; values above one indicate processing slower than the audio arrives.

On the bundled 14-second two-reader mix, one complete Edge run yielded two estimated speakers, 9.39 seconds of speech and 1.02 seconds of overlap. In the separate overlap fixture with 0.84 seconds of reference overlap, the model marked 1.48 seconds; 0.78 seconds intersected the annotated interval. A three-reader simultaneous mixture yielded two concurrent voices. Unknown assignments were preserved. [Audio measurements and corpus construction](audio.md)

Two-source Conv-TasNet improved permutation-matched SI-SDR by 12.75 dB on a 2.845-second controlled mixture with known clean sources. Single-thread WASM separation took 6.36 seconds. Intel WebGPU took 6.60 seconds. Source order and isolated-transcript quality remain experimental. [Model selection, measured latencies and licenses](models.md)

A three-minute, GPU-disabled Efficiency run looped the licensed recording through a Chromium virtual microphone and sustained live signal capture. The initial queue strategy skipped 16 six-second analysis windows during concurrent testing. At three minutes the queue contained four jobs and the latest measured processing delay was 66.8 seconds. A revision prioritized recent input and consolidated short ASR work under pressure. In a repeated two-minute workload, skipped windows fell from ten to two and maximum inference delay fell from 69.64 to 22.83 seconds. The revised run took 209.58 seconds including final queue draining for 119.72 seconds of captured audio. Use retained audio for review when inference falls behind. A twelve-hour accelerated reducer test covered duration accounting only. [Audio stress tests and follow-up](audio.md)

## Privacy and recovery

Fresh Firefox and WebKit contexts observed 32 and 44 requests respectively during production WASM sessions, with zero external destinations, request bodies or page errors. Edge observed 113 requests across a public CPU session, exports, refresh and offline recovery. Its separate WebGPU review observed 125 requests. Each downloaded its models from the same-origin Pages mirror. All three browsers produced transcript text and speaker activity while the network observers were active. Edge testing also inspected requests originating in the model workers. A separate failover test intentionally contacted Hugging Face for pinned model data. These measurements apply to the recorded flows and browsers. [Production measurements and request paths](production-checks.json)

Before consent, the microphone action reported the required confirmation. A denied microphone request stopped capture and left file import available. A virtual microphone on the public HTTPS origin processed 20 seconds, produced six transcript records and turned off at stop. Browser test devices exercised restart, device switching, simulated track interruptions and hidden-page pausing. The tests checked released tracks and retained WAV availability. No people were recorded. Model corruption, insufficient quota and GPU failure were injected deliberately. Source failover used an actual cross-origin model download. After a populated cache and successful inference, browser offline mode supported reloading and processing the reference recording.

## Reproduce and maintain

Run `npm ci`, `npm test` and `npm run build`. Use `node tests/product-browser.mjs --inference` for the UI suite, `node tests/review-browser.mjs` for two-source review and `node tests/soak-browser.mjs` for a virtual-microphone run. The `tests/corrections-browser.mjs` regression splits two actual intervals, merges the resulting speakers, applies a count override and checks the exported JSON. Browser tests write machine-local traces to the ignored `.qa/` directory. The model and audio reports describe fixtures, benchmark commands and fault-injection scenarios. Update the manifest digests, license notices and release evidence together when models change. The Actions runner used Node 24 and reported a deprecation advisory for actions declaring Node 20. Check action runtime support when updating the workflow. [Model verification](models.md) · [Audio verification](audio.md)

DesignFirst 0.1.1 guided the frontend. Two interactive prototypes compared the position of device status relative to configuration. The selected form-first structure keeps microphone status visible while changing backend on a narrow screen. The handoff and delivery validators passed, and the production build received keyboard, layout, error-state and real-input regression checks. [Design report](design.md)
