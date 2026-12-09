# Audio processing and evaluation

## Capture and measurement

The microphone opens after a start action and participant consent. Pause, Stop, a hidden page, input loss and a suspended audio context release the input tracks. Resume requests a new stream. A silent-output AudioWorklet collects PCM without sending a monitor signal to the speakers. A dedicated worker receives samples, measures the input and produces 16 kHz mono packets for inference. The sample file combines two licensed audiobook readers in a new mix. [Web Audio worklets](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) · [Sample credits](../public/samples/CREDITS.txt)

File import uses the browser decoder or a bounded PCM WAV reader. The WAV reader supports integer 8-, 16-, 24- and 32-bit PCM and 32-bit IEEE float PCM. Frequency and level measurements refer to the decoded audio and its displayed analysis sample rate. The original encoded sample rate can be unavailable. Multichannel input is mixed down, so out-of-phase channels can cancel.

| Measurement | Method and interpretation |
| --- | --- |
| Waveform | Minimum and maximum samples in consecutive eight-sample groups from the display window |
| Spectrum, spectrogram | 2,048-point Hann-windowed FFT, one-sided amplitude, frequency spacing equal to the analysis sample rate divided by 2,048 |
| RMS, peak, clipping | RMS and largest absolute sample in the current measured packet, reported in dBFS. Clipping flags samples at or above 0.999 full scale. Digital silence has a display floor of −120 dBFS. |
| Pitch estimate | Periodicity estimate using a normalized difference function, approximately 65–500 Hz. Aperiodic and quiet input can return unavailable. |
| Frequency distribution | Relative power in bands below 160 Hz, 160–500 Hz, 500 Hz–2 kHz, 2–5 kHz and above 5 kHz, bounded by Nyquist |
| Estimated background and SNR | Tenth percentile of recent packet RMS values, available after at least twelve observations with a measurable lower decile. SNR subtracts estimated background power from total power, then compares the remaining power with the background. Stationary input and near-floor intervals can return unavailable. Continuous speech can contaminate the estimate. |
| Quiet and speech | Before model results, the −58 dBFS RMS gate marks quiet and unclassified intervals. The segmentation model later revises these to non-speech, speech, overlap or uncertain. Non-speech can contain audible background sound. |

All levels describe the digital input. Environmental sound pressure requires a calibrated microphone, a known gain chain and a physical reference.

## Session interpretation

Efficiency submits six-second inference windows. Maximum and post-session review use ten-second windows. The live queues hold up to four and twelve waiting windows respectively. A full queue releases the oldest waiting window and leaves an unclassified interval and a session notice. When at least two additional jobs are waiting, ASR combines short phrases into one inference for that window. While paused, capture and scheduling stop. An already running inference may finish.

Segmentation predicts up to three window-local speaker slots, with up to two active at once. For each slot, at least 0.9 seconds of clean, single-speaker material is required for a WeSpeaker embedding. The session classifier compares normalized vectors by cosine similarity. It updates a matched centroid only above 0.52 similarity and a 0.07 margin over competing centroids. A score below 0.32 can start a new cluster. Intermediate, conflicted and overlapping-only speech can remain unassigned. These thresholds are experimental operating points. Segmentation and embeddings run on the device. [Segmentation model card](https://huggingface.co/pyannote/segmentation-3.0)

The unique-speaker estimate uses both assigned identities and the highest observed concurrency. Without clean embeddings, concurrency only establishes a lower bound. The estimate counts voices heard in the recording. A manual correction can override it. Speaking percentages use the session duration as the denominator. Percentages can sum above 100% when activity overlaps. Regions and exports share a single time base.

ASR uses disjoint utterance intervals. The interval ID remains the same as partial tokens become final, avoiding repeated copies of successive decoder output. Mixed and uncertain utterances remain anonymous. The selected recognition language is distinguished from automatically detected language in JSON. A numeric transcript confidence is absent when the decoder supplies none.

Live microphone PCM is held for the inference window and queue. Full-session retention requires explicit opt-in. The retention caps are 64 MiB in Efficiency and 256 MiB in Maximum. Exceeding the cap releases retained PCM and leaves live analysis running. File review uses the analyzed portion of the imported file. WAV export produces mono PCM16 at 16 kHz. Clearing the session releases imported audio, retained PCM, transcript and session-local speaker features. Cached models are managed separately.

Post-session review stages its results in memory and commits after successful completion. Cancelling keeps earlier results. Hand-edited transcript intervals and manually assigned timeline intervals are preserved. The change in windowing may improve or degrade individual results.

Maximum review can execute one future segmentation window while the current window runs embedding or transcription, on systems reporting at least four logical cores and at least four GB of device memory when that estimate is available. Concurrent submissions to different workers were observed in the CPU verification.

Optional two-source separation requires a separate model installation, an explicit review option, Maximum mode, segmentation and ASR. Review selects utterances containing at least 0.4 seconds of estimated overlap, using 1–8-second windows with word context. It checks each estimated source for speech and transcribes it independently. Source A and B are hypotheses local to one interval. They receive separate transcript IDs and an overlap flag and do not add people to the timeline. A cancelled or failed review preserves the previous session. Retrying without separation processes the original mixture.

## Recorded results

The following ten 10-second fixtures ran in headless Microsoft Edge on Windows with GPU and WebGPU disabled, outside cross-origin isolation. Pyannote and WeSpeaker ran through single-thread WASM. Tests used three English LibriSpeech readers. The timing reference labels each source active when a 20 ms frame exceeds −47 dBFS RMS. It is a reproducible acoustic proxy for attribution, with no human-annotated frame boundaries. [LibriSpeech corpus](https://www.openslr.org/12/)

| Input | Known readers | Estimated readers | Assigned IDs | Peak concurrent | Reference overlap (s) | Estimated overlap (s) | Matched overlap (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Silence | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| One reader | 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| Alternating readers | 2 | 2 | 2 | 1 | 0 | 0 | 0 |
| Same reader twice | 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| Partial overlap | 2 | 2 | 1 | 2 | 0.84 | 1.48 | 0.78 |
| Aligned starts with overlap | 2 | 2 | 0 | 2 | 1.36 | 2.10 | 1.28 |
| Three simultaneous readers | 3 | 2 | 1 | 2 | 2.58 | 1.86 | 1.56 |
| Partial overlap with deterministic white noise | 2 | 2 | 1 | 2 | 0.84 | 1.40 | 0.78 |
| Turns at 1.25× and 0.8× speed | 2 | 2 | 2 | 1 | 0 | 0 | 0 |
| Noise alone | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

On the bundled 14-second two-reader recording, Efficiency live analysis produced six final records, two speaker IDs and 1.02 seconds of overlap. A post-session pass on the same input produced four records, two IDs and 0.73 seconds of overlap. Both detected a maximum of two simultaneous voices. One clean sentence matched the reference except for the inflection of “returned.” Another clean sentence was recognized correctly. Errors remained in the mixed passage. These tasks use a small set of clips and do not establish a population accuracy or word error rate.

The same automated session exercised pause/resume, six export formats, manual edits, a cancelled review, WAV export and memory clearing. It emitted 140 signal snapshots. Browser-level microphone denial produced a real permission error. A granted virtual microphone ran at 48 kHz. The old track ended on pause and its replacement ended on stop. No raw recording was available with retention disabled. A separate test injected track-ended, mute and pagehide events, verified track release, changed devices and exported 47,828 bytes after opting into retention. The browser context observed 64 GET requests, all same-origin and zero non-GET requests, in the first development run. Deployment verification is reported separately.

A two-minute CPU stress run captured 119.85 seconds from a virtual microphone looping the bundled mix. Several browser model tests ran concurrently. The initial scheduler produced 24 transcript records, skipped 10 six-second windows, reported up to 69.64 seconds of inference delay and finished draining 194.83 seconds after starting. Capture lag stayed under 0.94 seconds. This observation motivated changing which windows survive overload and batching ASR when the queue grows. A streaming session can remain responsive while AI analysis falls behind.

The revised scheduler captured 119.72 seconds on the same competing-workload test, produced 24 transcript records and skipped two windows. The largest measured queue delay was 22.83 seconds. The final worker finished 209.58 seconds after start. Both runs left the raw recording unretained. Competing workloads prevent a controlled timing comparison.

The DSP regression identified a 375 Hz sine at the expected FFT bin and measured −9.03 dBFS RMS and −6.02 dBFS peak at half amplitude. Resampling a 44.1 kHz source delivered the same 16,000 samples across arbitrary packet boundaries as one batch. An accelerated twelve-hour timeline test accumulated 43,200 seconds and retained 720 runs. Physical unplug, mobile background termination, acoustic calibration and a multi-hour live recording require separate device trials.

### Separation research

The 20,166,704-byte Conv-TasNet graph improved two-source scale-invariant SDR by 12.75 dB on a level-matched 2.845-second fixture. In a separate end-to-end Maximum review using WASM and Whisper Base, the 14-second sample produced two overlapping records between 10.000 and 13.250 seconds. Source A gave “And again, this time harder. Still no answer.” Source B gave “I always am.” Two end-to-end runs produced the same source hypotheses. The separator took 5.14 and 6.48 seconds for that 3.25-second utterance. WebVTT exported both hypotheses with anonymous source labels. The timeline still counted two voices. General accuracy under reverberation, other languages and real meetings requires further validation. [Evaluated Conv-TasNet conversion](https://huggingface.co/iamdgarcia/ConvTasNet_Libri2Mix_sepnoisy_16k-onnx/tree/da34e6715813c8825f2b238977b35ebdf21e3c7e)

The Apache-licensed 16 kHz SepFormer conversion with SHA-256 `759a0326c99b6fc695bebb7ac9c8037c3d15d44ecf277c07d8d6edfb44db0084` ran through this application's browser runtime with a two-second two-reader mix. The 106,063,776-byte graph loaded in 6.1 seconds. Inference took 56.5 seconds on one WASM thread under concurrent local testing. Against the original source tracks, scale-invariant signal-to-noise ratio increased by 12.51 dB and 4.95 dB. This makes it a research alternative for offline work. The candidate targets two sources. [Upstream SpeechBrain model](https://huggingface.co/speechbrain/sepformer-whamr16k) · [Evaluated conversion](https://huggingface.co/codebucketsolutions/sepformer-whamr16k-onnx/tree/9e2bd8ea10824394f796a1a5229a0478dce3d119)

## Reproduction

Run `node --test tests/audio.test.js` for deterministic DSP, portable decoding, interval and export regressions. For the real-model suite, prepare the application models, set `EDGE_PATH` if needed, and set `AUDIO_FIXTURES` to a directory with mono 16 kHz PCM conversions of LibriSpeech clips 6930-75918-0000, 2277-149896-0033 and 3660-172183-0012 named after their IDs with a .wav extension. Run `node tests/audio-browser.mjs`. Use `--soak` for a two-minute virtual microphone run, `--capture` for input interruption tests, and `--separation` for the optional Maximum review. These three switches use the bundled mix. Results are emitted under the ignored `.qa` directory. Only the test harness serves the reference files.
