"""Rebuild the bundled two-reader mix from unmodified 16 kHz mono WAV conversions.

Usage: python scripts/audio-sample.py /path/to/decoded/librispeech/clips
Clip IDs, license and source archives are listed in public/samples/CREDITS.txt.
"""
from array import array
from pathlib import Path
import sys
import wave

rate = 16000
events = [
    (0.5, "6930-75918-0000"),
    (4.4, "2277-149896-0033"),
    (7.8, "6930-75918-0007"),
    (9.3, "2277-149896-0034"),
]
mix = array("i", [0]) * (rate * 14)
for start, clip in events:
    with wave.open(str(Path(sys.argv[1]) / (clip + ".wav")), "rb") as source:
        assert (source.getframerate(), source.getnchannels(), source.getsampwidth()) == (rate, 1, 2)
        audio = array("h", source.readframes(source.getnframes()))
        gain = 14000 / max(abs(sample) for sample in audio)
        for index, sample in enumerate(audio, round(start * rate)):
            mix[index] += round(sample * gain)
with wave.open("public/samples/two-readers.wav", "wb") as target:
    target.setparams((1, 2, rate, 0, "NONE", "not compressed"))
    target.writeframes(array("h", mix).tobytes())
