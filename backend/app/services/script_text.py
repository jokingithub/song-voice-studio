from __future__ import annotations

import re
import uuid

from ..schemas.script import ScriptLine, ScriptLines


_STAMP = r"(\d{1,2}):([0-5]\d):([0-5]\d)[,.](\d{1,3})"
_TIMING = re.compile(rf"{_STAMP}\s*-->\s*{_STAMP}(?:\s+.*)?")
_SPEAKER = re.compile(r"^([^\n:：]{1,64})[：:](?!//)\s*(.+)$", re.DOTALL)


def _milliseconds(hours: str, minutes: str, seconds: str, milliseconds: str) -> int:
    return ((int(hours) * 60 + int(minutes)) * 60 + int(seconds)) * 1000 + int(milliseconds.ljust(3, "0"))


def _line(text: str, start: int, end: int | None = None) -> ScriptLine:
    speaker = "说话人 1"
    if match := _SPEAKER.match(text):
        speaker, text = match.groups()
    if end is None:
        # Un-timed text gets an editable estimate based on Han characters and words.
        units = len(re.findall(r"[\u3400-\u9fff]|[A-Za-z0-9]+", text)) or len(text)
        end = start + max(1000, units * 300)
    return ScriptLine(id=uuid.uuid4().hex, start_ms=start, end_ms=end, speaker=speaker, text=text)


def import_script(text: str) -> ScriptLines:
    text = text.removeprefix("\ufeff").strip().replace("\r\n", "\n").replace("\r", "\n")
    lines = []
    if "-->" in text:
        for index, block in enumerate(re.split(r"\n[ \t]*\n+", text), start=1):
            rows = block.strip().splitlines()
            if rows and rows[0].strip().isdecimal():
                rows = rows[1:]
            timing = _TIMING.fullmatch(rows[0].strip()) if len(rows) > 1 else None
            if not timing:
                raise ValueError(f"第 {index} 条 SRT 字幕缺少有效时间或正文")
            parts = timing.groups()
            lines.append(_line("\n".join(rows[1:]).strip(), _milliseconds(*parts[:4]), _milliseconds(*parts[4:])))
    else:
        for row in text.splitlines():
            if row.strip():
                lines.append(_line(row.strip(), lines[-1].end_ms if lines else 0))
    return ScriptLines(lines=lines)


def _timestamp(milliseconds: int) -> str:
    seconds, fraction = divmod(milliseconds, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{fraction:03d}"


def subtitles(lines: list[ScriptLine]) -> str:
    blocks = []
    for index, line in enumerate(sorted(lines, key=lambda item: item.start_ms), start=1):
        timing = f"{_timestamp(line.start_ms)} --> {_timestamp(line.end_ms)}"
        text = "\n".join(row.strip() for row in line.speech.splitlines() if row.strip())
        blocks.append(f"{index}\n{timing}\n{text}\n\n")
    return "".join(blocks)
