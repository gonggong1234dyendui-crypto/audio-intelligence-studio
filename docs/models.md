# Browser inference and model evaluation

Audio Intelligence processes 16 kHz mono PCM in dedicated module workers. Live recognition runs on successive bounded speech windows, with provisional text emitted during token generation. English is the default. The language picker is generated from the 99 language tokens in the pinned multilingual Whisper configuration. Auto Detect predicts the first language token from the audio, then transcribes in that language. Selecting a language explicitly supplies that decoder prompt. Transcripts preserve the model output. Decoder scores are not calibrated transcription confidence.

## Installed packs

| Pack | Data transferred | ONNX precision | Role and evidence |
| --- | ---: | --- | --- |
| Whisper Tiny | 43,613,734 bytes | Quantized 8-bit | Efficiency ASR. Lowest tested Whisper footprint. Recovered all eight words in the English reference on Edge and Firefox. |
| Whisper Base | 208,840,059 bytes | FP32 encoder, Q4 merged decoder | Maximum ASR. Produced a more accurate Mandarin sentence in the small test. This graph runs on CPU and GPU. |
| Pyannote Segmentation 3.0 | 5,987,474 bytes | FP32 | A 10-second powerset model supplies silence, single-speaker and two-speaker overlap regions. Its three local slots can change between windows. |
| WeSpeaker ResNet34-LM | 26,535,958 bytes | FP32 | Produces 256-dimensional embeddings for grouping turns within a session. Short or noisy excerpts can be ambiguous. |
| Conv-TasNet Libri2Mix sepnoisy | 20,166,704 bytes | FP32 | Optional two-source separation during post-session review. Output order can change for each window. The two outputs can retain crosstalk. |

The standard Efficiency installation occupies 76,137,166 bytes of model data. Maximum occupies 241,363,491 bytes. Both profiles share segmentation and embedding files. The separator is an additional manual download. The browser also retrieves about 22.5 MB of runtime JS and WASM on first use. Disk figures exclude browser metadata, HTTP compression and the app shell. Weights expand into runtime memory together with activations, audio windows and decoder state. Exact peak process memory is unavailable through a portable browser API. Installation and SHA-256 verification require headroom for the largest individual file.

The model catalogue lists every file, byte count, SHA-256 and source revision. The build fetches data from pinned Hugging Face URLs, verifies it and prepares a static site mirror. The model manager checks the site mirror first and retries through Hugging Face if a transfer or digest check fails. Both sources must match the same digest. The inference worker consumes the verified cache and loads runtime code from the published application. Model weights, tokenizer files and configs are data. The build also pins the npm runtime archive and the extracted files. [Model manifest](../src/ml/models.json) · [Runtime preparation](../scripts/ml-runtime.mjs) · [Licenses and credit](model-licenses/ATTRIBUTION.md)

## Mode and backend

Efficiency uses Whisper Tiny and single-thread WASM. Its 8-bit ASR graph produced corrupt transcripts on the tested Intel WebGPU adapter despite successful execution, so this pack uses WASM for transcription on all devices. Other eligible models still follow the selected backend. Maximum uses the larger Whisper Base even when the device has no GPU. Selecting WASM prevents a GPU session from being created. Auto and WebGPU request an adapter for eligible graphs. A GPU session can assign individual unsupported operators to CPU. Hardware utilization percentages and operation-by-operation placement are unavailable.

A rejected device request or inference exception replays pending audio windows on a new WASM worker. The fresh worker clears the runtime's failed GPU initialization state. Each model has a bounded queue. Selecting a new mode or backend releases the old workers. With cross-origin isolation, Maximum can allocate half the reported logical processors per WASM worker. Standard GitHub Pages runs single-thread SIMD WASM when isolation is unavailable. A modern WebAssembly SIMD implementation is required. [ONNX Runtime environment flags](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html)

## Candidate research

| Candidate | Decision |
| --- | --- |
| Whisper Tiny and Base, Hugging Face ONNX Community | Tested both models with the same English speech and with synthetic Mandarin. Chosen for compatible decoder prompts, multilingual tokenization and browser WASM execution. [Tiny](https://huggingface.co/onnx-community/whisper-tiny) · [Base](https://huggingface.co/onnx-community/whisper-base) |
| Moonshine Tiny | Smaller English ASR candidate. The reviewed checkpoint's language coverage is narrower than multilingual Whisper. No local accuracy benchmark was run for Moonshine. [Model card](https://huggingface.co/onnx-community/moonshine-tiny-ONNX) |
| whisper.cpp WASM | Viable CPU runtime with a separate model format and tokenizer path. The tested ONNX runtime also executes the speaker models and WebGPU path. [Browser example](https://github.com/ggml-org/whisper.cpp/tree/master/examples/whisper.wasm) |
| Silero VAD | A compact dedicated speech gate. Pyannote already supplies neural VAD and overlap estimates in one pass. The monitor also uses signal measurements without installed models. Silero was reviewed at the model-card level. [Silero VAD](https://github.com/snakers4/silero-vad) |
| Pyannote plus WeSpeaker | The segmentation output has seven trained states covering silence, three local speaker slots and three pairs. Embeddings associate single-voice excerpts across windows. Clustering and overlap detection remain estimates. [Segmentation](https://huggingface.co/onnx-community/pyannote-segmentation-3.0) · [Embedding](https://huggingface.co/onnx-community/wespeaker-voxceleb-resnet34-LM) |
| SepFormer Libri2Mix | A real WASM probe of the 106 MB graph improved the two reference sources' SI-SNR by 12.51 dB and 4.95 dB on a two-second mixture. Inference took about 56.5 seconds on the test device under concurrent load. [ONNX export](https://huggingface.co/codebucketsolutions/sepformer-libri2mix-onnx) |
| Conv-TasNet Libri2Mix | Chosen for optional post-session separation. Its 16 kHz FP32 graph produced two improved reference signals with a smaller download. The comparison used different two-reader excerpts and does not establish comparative model accuracy. [Upstream model](https://huggingface.co/JorisCos/ConvTasNet_Libri2Mix_sepnoisy_16k) · [ONNX export](https://huggingface.co/iamdgarcia/ConvTasNet_Libri2Mix_sepnoisy_16k-onnx) |

Noise floor and SNR are signal estimates in digital units. The application does not require a denoising model. Reviews of alternative candidates did not include a general accuracy ranking or an audit of every compatible device.

## Measurements

Recorded on Windows, Intel Core i7-8565U, eight reported logical processors, approximately 16 GB RAM, Intel UHD Graphics 620. The English input was the 3.505-second LibriSpeech test-clean clip 6930-75918-0000. Times below are observed calls on this machine during development with concurrent workloads. RTF is elapsed inference time divided by input duration. A value above one means this window took longer to process than its duration. Initialization and downloads are separate. These short audio samples are functional checks and offer limited evidence about accuracy in other rooms, accents and languages. [Machine-readable test results](model-validation.json)

| Edge 158 path | Load | Inference | RTF | Output |
| --- | ---: | ---: | ---: | --- |
| Single-thread WASM, segmentation | 1.04 s | 0.36 s | 0.10 | One main speaker region |
| Single-thread WASM, embedding | 0.95 s | 1.11 s | 0.32 | 256 finite values |
| Single-thread WASM, Tiny English | 2.57 s | 4.13 s | 1.18 | All eight words, nine partial updates |
| Single-thread WASM, Tiny Auto Detect | Already loaded | 6.91 s | 1.97 | English and the same eight words |
| Single-thread WASM, Base English | 6.04 s | 10.28 s | 2.93 | One spelling substitution, Concorde for Concord |
| Intel WebGPU, Base English | 6.06 s | 6.41 s | 1.83 | Same spelling substitution |
| Intel WebGPU, segmentation | 1.43 s | 2.62 s | 0.75 | One main speaker region |
| Intel WebGPU, embedding | 0.75 s | 2.97 s | 0.85 | 256 finite values |

An additional Base WebGPU run took 13.53 s. Transcription latency varies materially with this device and competing work. Both ASR checkpoints use a fixed Whisper encoder context, which makes very short windows costly. The mode names select model profiles and do not guarantee real-time operation.

For the optional separator, two clean LibriSpeech readings were cropped to 2.845 s and mixed with equal RMS. The mixture had approximately 0.35 dB SI-SDR against each reference. The single-thread WASM outputs had matched SI-SDR values of 13.00 and 13.21 dB. Mean improvement was 12.75 dB with 6.36 s inference. WebGPU produced 12.76 dB mean improvement and took 6.60 s. Source order was matched to the known references only for evaluation. Three simultaneous speakers exceed this separator's two-source output capacity.

Additional checks included the following.

- Edge CPU runs used both GPU-disable launch flags and verified that a WebGPU adapter could not be obtained. The non-isolated worker used one WASM thread. An isolated CPU-only origin used four threads for actual segmentation.
- The 5.44-second Mandarin synthetic test used an installed Mandarin voice. Tiny detected Chinese and preserved the original language, with errors in the final phrase. Base with Chinese selected produced the expected sentence using traditional characters.
- Firefox 159 for Windows, with WebGPU disabled, ran all four core graphs on WASM. Tiny produced the full English sentence in 6.93 s. Base took 16.35 s and made the same spelling substitution.
- The Playwright WebKit 27.2 Windows port ran all four core graphs on WASM from decoded PCM. Tiny produced “Concord return to its place amidst the tents.” The port lacks Web Audio, so this test supplies a decoded PCM fixture. Apple Safari and iOS hardware were unavailable.
- Fault injection covered GPU device creation and execution failures. Both recovered through a fresh WASM worker and completed segmentation. The production application contains no injected failures.
- Ten browser storage tests covered both sources unavailable, actual cross-origin source failover, reuse without network, cache detection on restart, byte corruption and repair, removal, quota rejection, pause and ranged resume, update detection and cancellation. Quota exhaustion and the pause timing were injected to exercise deterministic failure handling.
- The test origin observed GET requests for model data, local code, WASM and explicit test audio. Ordinary local inference required no external requests. The failover test fetched revision-pinned model files from Hugging Face. This test evidence covers these flows and browser conditions.
- Accuracy on other languages, real-time behavior on phones, scalar-only WASM devices, Safari/iOS hardware and long-running thermal behavior remain unverified. The onset and end of overlap and the number of unique voices can be wrong.

## Reproduction and maintenance

Run the model preparation script before building. Set AUDIO_FIXTURES to a directory with mono 16 kHz PCM16 WAVs extracted from LibriSpeech test-clean, including 6930-75918-0000 and 2277-149896-0033. On Windows, the default test directory is the audio-intelligence-librispeech-fixtures subdirectory of the user temporary directory. Node 22.12 or later, project development dependencies and a local Edge installation are required for the Edge harness. Set EDGE_PATH if the executable is elsewhere. The Firefox and WebKit checks use Playwright browser builds. Tests keep browser profiles isolated and write raw local results to the ignored .ml-work directory. [LibriSpeech dataset and attribution](https://www.openslr.org/12/)

~~~sh
node scripts/ml-runtime.mjs
node tests/ml-browser.mjs
node tests/ml-browser.mjs --gpu
node tests/ml-browser.mjs --isolated
node tests/ml-browser.mjs --gpu --fallback
node tests/ml-browser.mjs --gpu --run-failure
node tests/ml-browser.mjs --storage
node tests/ml-browser.mjs --separation
node tests/ml-browser.mjs --gpu --separation
node tests/ml-browser.mjs --mandarin
node tests/ml-firefox.mjs
node tests/ml-firefox.mjs --webkit
~~~

The Mandarin harness expects mandarin.wav in the fixture directory. On Windows with a Chinese system voice, tests/ml-synthetic-mandarin.ps1 generates this file at its Destination parameter.

To update a model, verify the upstream license, select a commit, record all necessary file sizes and SHA-256 digests, build the mirror and repeat inference and integrity tests on CPU and GPU. A changed revision activates the update state in a previously installed profile. Preserve the genuine source-failover check and the known English transcript assertion because a graph can finish successfully while producing unusable text.

