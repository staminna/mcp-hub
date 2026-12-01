# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["kokoro-onnx", "soundfile", "numpy"]
# ///
"""Speaks every line of script.json with Kokoro, a voice model that runs on this machine
(nothing is sent anywhere), and writes how long each line lasts: the films are timed from that.

    uv run video/voice.py

The model files (kokoro-v1.0.onnx, voices-v1.0.bin) go in video/build/models, from
https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
"""
import json
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

here = Path(__file__).parent
script = json.loads((here / "script.json").read_text())
models = here / "build" / "models"
out = here / "build" / "audio"
out.mkdir(parents=True, exist_ok=True)

kokoro = Kokoro(str(models / "kokoro-v1.0.onnx"), str(models / "voices-v1.0.bin"))
voice = script["voice"]


def trimmed(samples: np.ndarray, rate: int) -> np.ndarray:
    """Without the silence before and after, so a line starts when its scene says it does."""
    loud = np.flatnonzero(np.abs(samples) > 0.01)
    if loud.size == 0:
        return samples
    margin = int(rate * 0.03)
    return samples[max(loud[0] - margin, 0): loud[-1] + margin]


timings = {}
for name, film in script["films"].items():
    timings[name] = {}
    for scene in film["scenes"]:
        if not scene.get("say"):
            continue
        samples, rate = kokoro.create(scene["say"], voice=voice["name"], speed=film["speed"], lang=voice["lang"])
        samples = trimmed(samples, rate)
        sf.write(out / f"{name}-{scene['id']}.wav", samples, rate)
        timings[name][scene["id"]] = round(len(samples) / rate, 3)
    said = sum(timings[name].values())
    print(f"{name} s film: {said:.1f} s spoken of {film['seconds']} s, {len(timings[name])} lines")
    for scene_id, seconds in timings[name].items():
        print(f"  {scene_id:8} {seconds:5.2f}")

(out / "timings.json").write_text(json.dumps(timings, indent=1) + "\n")
