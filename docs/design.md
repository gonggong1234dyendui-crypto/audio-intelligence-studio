# Interface design and verification

Audio Intelligence opens on session setup. The processing profile, inference backend, recognition language and download permission come before entry. Opening the workstation leaves the microphone off. The reference audio action starts an explicitly selected, bundled file.

The full DesignFirst 0.1.1 workflow started with a local browser capability probe and two interactive HTML slices. Both used the same settings, device states and actions. At 390 by 740 CSS pixels, focusing the backend in the readiness-first layout scrolled the microphone indicator offscreen. The form-first layout kept it visible. The final design keeps microphone status in a sticky bar and places device information after configuration in the narrow-screen reading order.

The setup illustration is an original static parametric drawing. Live waveform, FFT, spectrogram, RMS and peak displays consume frames from the signal worker. The frequency axis on the spectrum and spectrogram is logarithmic. The level meter shows frame RMS in green and frame peak in amber, on a scale from −60 to 0 dBFS. The spectrogram keeps up to 256 measured frames. Its horizontal spacing corresponds to analysis frames.

## Browser observations

| Action | Observed result |
| --- | --- |
| Open the production bundle under a project subpath | Initialization, artwork, application worker and bundled reference audio loaded. |
| Select Maximum performance with WASM | Mode and backend stayed independently selectable. |
| Tab from backend, then activate the primary button | Focus passed through language, automatic downloads and Enter workstation. Enter opened the workstation. |
| Toggle both native radios and the native download switch | Pointer activation worked at 320, 390, 1024 and 1440 CSS pixels. |
| Open model manager with long revision identifiers | All entries fitted the same four widths without horizontal overflow. |
| Start microphone with consent unchecked | A consent message remained visible above the input section. The microphone stayed off. |
| Select the bundled Two readers file | The source label, clock, live canvas and dBFS measurements updated. Pause, resume and stop changed the transport state. |
| Open session review and performance | Session statistics and runtime fields appeared. The interaction test recorded zero page errors. |

This design run used Windows desktop Edge 158 and viewport emulation. Physical mobile devices, screen-reader testing and human usability studies are outstanding. Separate model and privacy reports cover inference and network testing.

The self-reviewed evidence record includes the compared prototypes, original screenshots, and the observation for each tested state. The DesignFirst handoff and delivery validations both passed. [DesignFirst record](../.designfirst/runs/studio/record.json)

## Timeline interaction

The review plot lays out activity, individual session-local speakers, and transcript markers against a shared centisecond ruler. Each speaker lane includes its assigned portion of an overlap. Activity and speaker filters also update the interval table. The marker selector supports keyboard navigation and displays the originating language's transcript text. Intervals with incomplete speaker assignments keep an unassigned lane.

A 14-second run of the bundled Two readers file with GPU disabled produced two speaker lanes and an overlap from 9.62 to 10.64 seconds. Keyboard selection of the first transcript marker at 0.90 seconds highlighted the interval containing that timestamp. Filtering Speaker 001 retained the shared overlap and hid the other speaker lane. The 390-pixel viewport did not overflow. [Timeline capture](../.designfirst/runs/studio/speaker-timeline.png) · [Interaction output](../.designfirst/runs/studio/speaker-timeline.json)
