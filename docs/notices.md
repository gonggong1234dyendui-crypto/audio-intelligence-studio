# Third-party notices

| Component | Role | License and source |
| --- | --- | --- |
| Transformers.js 3.7.6 | Browser model loading, preprocessing and token decoding | [Apache-2.0](https://www.npmjs.com/package/@huggingface/transformers/v/3.7.6) |
| ONNX Runtime Web | WebAssembly and WebGPU execution inside Transformers.js | [MIT license and third-party notices](https://github.com/microsoft/onnxruntime) |
| Vite | Development server and production bundler | [MIT](https://github.com/vitejs/vite/blob/main/LICENSE) |
| Playwright | Browser testing | [Apache-2.0](https://github.com/microsoft/playwright/blob/main/LICENSE) |
| OpenAI Whisper Tiny and Base, ONNX Community conversions | Multilingual ASR | [Original MIT license](https://github.com/openai/whisper/blob/main/LICENSE) · [Tiny conversion](https://huggingface.co/onnx-community/whisper-tiny) · [Base conversion](https://huggingface.co/onnx-community/whisper-base) |
| Pyannote Segmentation 3.0, ONNX Community conversion | Speech activity and overlap | [MIT model card](https://huggingface.co/onnx-community/pyannote-segmentation-3.0) |
| WeSpeaker ResNet34-LM, ONNX Community conversion | Session-local speaker embeddings | [CC BY 4.0 model card](https://huggingface.co/onnx-community/wespeaker-voxceleb-resnet34-LM) |
| Conv-TasNet | Optional two-source separation in review | [CC BY-SA 4.0 license](model-licenses/CONVTASNET-CC-BY-SA-4.0.txt) · [Model attribution](model-licenses/ATTRIBUTION.md) |
| LibriSpeech, OpenSLR resource 12 | Two-reader audio sample | [Authors, narrators, source and adaptation notes](../public/samples/CREDITS.txt) |

The application ships the revision-pinned, converted files listed in the model catalogue. The application makes no further changes to those files. The inference runtime is copied from an integrity-pinned npm archive. All charts, interface icons and the wave-study illustration were created for this project.
