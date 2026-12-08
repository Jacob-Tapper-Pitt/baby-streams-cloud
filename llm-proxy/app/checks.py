"""Checks on what the model returns (the laptop version's rules)."""
import json
import re

HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
NUMBERING = re.compile(r"^\d+\.\s*")


def has_han(s) -> bool:
    return bool(HAN.search(str(s)))


def parse_lines(content, n: int, target: str):
    """The model's JSON → exactly n lines, or None (the caller falls back)."""
    try:
        data = json.loads(content or "{}")
    except (ValueError, TypeError):
        return None
    out = data if isinstance(data, list) else data.get("lines") if isinstance(data, dict) else None
    if not isinstance(out, list) or len(out) != n:
        return None
    lines = [NUMBERING.sub("", str(x or "")).strip() for x in out]
    wrong = sum(1 for x in lines if (not has_han(x)) == (target == "zh"))
    return None if wrong > n / 4 else lines


def parse_text(content, target: str):
    try:
        data = json.loads(content or "{}")
    except (ValueError, TypeError):
        return None
    text = data.get("text") if isinstance(data, dict) else None
    if not isinstance(text, str) or not text.strip():
        return None
    text = text.strip()
    if target == "zh" and not has_han(text):
        return None
    return text


def estimate_tokens(body: dict) -> int:
    """A reservation: about one token per three characters in, plus the most out."""
    chars = sum(len(str(m.get("content", ""))) for m in body.get("messages", []))
    return chars // 3 + 1 + int(body.get("max_tokens", 256))
