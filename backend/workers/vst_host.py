"""Run one native effect per child process. Only framed float32 audio crosses the pipe."""
from __future__ import annotations

import json
import os
import struct
import sys
from pathlib import Path


HEADER = struct.Struct("<cI")


def main() -> None:
    # Keep incidental output from native libraries away from the binary protocol.
    pipe = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())

    def send(kind: bytes, payload: bytes) -> None:
        pipe.write(HEADER.pack(kind, len(payload)))
        pipe.write(payload)
        pipe.flush()

    try:
        import numpy as np

        plugin, rate, libs = sys.argv[1:]
        if Path(libs).is_dir():
            sys.path.insert(0, libs)
        from pedalboard import load_plugin

        effect = load_plugin(plugin)
        sample_rate = int(rate)
        effect.process(np.zeros(1024, dtype=np.float32), sample_rate, reset=True)
        latency = int(effect.reported_latency_samples)
        send(b"J", json.dumps({"latency_samples": latency}).encode())
        while header := sys.stdin.buffer.read(HEADER.size):
            kind, size = HEADER.unpack(header)
            if kind != b"A" or not 0 < size <= 4 * sample_rate:
                break
            audio = np.frombuffer(sys.stdin.buffer.read(size), dtype="<f4")
            result = effect.process(audio, sample_rate, reset=False).ravel()
            if len(result) != len(audio) or not np.isfinite(result).all():
                raise ValueError("插件输出无效")
            send(b"R", np.clip(result, -1, 1).astype("<f4", copy=False).tobytes())
    except Exception as exc:
        send(b"E", json.dumps({"message": str(exc)[:300]}).encode())


if __name__ == "__main__":
    main()
