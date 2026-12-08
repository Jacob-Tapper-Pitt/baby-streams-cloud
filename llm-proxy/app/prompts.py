"""The prompts (ported from the laptop version's lib/subtitles/llm.js), and
the request bodies sent to vLLM's OpenAI-compatible API."""

SUBTITLES = (
    "You translate film and TV subtitles from English into natural, colloquial Simplified Chinese as used in Mainland China. "
    "Keep each line short like a real subtitle. Keep names consistent. Do not add notes or explanations. "
    'Reply with JSON only: {"lines": ["…", "…"]}, exactly one translated string per input line, in the same order.'
)

def lang_name(code: str, *, chat: bool = False) -> str:
    if code == "zh":
        return "natural, colloquial Simplified Chinese as used in Mainland China" if chat else "natural Simplified Chinese"
    return "natural, casual English" if chat else "natural English"


def numbered(lines):
    return "\n".join(f"{i + 1}. {' '.join(str(l).split())}" for i, l in enumerate(lines))


def lines_schema(n: int) -> dict:
    """vLLM's structured output: exactly n strings (the laptop version could
    only hope the model counted right)."""
    return {"type": "json_schema", "json_schema": {"name": "lines", "schema": {
        "type": "object", "additionalProperties": False, "required": ["lines"],
        "properties": {"lines": {"type": "array", "items": {"type": "string"}, "minItems": n, "maxItems": n}},
    }}}


def subtitles_request(lines, context, *, source="en", target="zh"):
    ctx = ("Earlier lines, for context only (do not translate):\n" + "\n".join(context) + "\n\n") if context else ""
    system = SUBTITLES if target == "zh" else SUBTITLES.replace("from English into natural, colloquial Simplified Chinese as used in Mainland China", f"into {lang_name(target)}")
    return {
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": f"{ctx}Translate these {len(lines)} subtitle lines:\n{numbered(lines)}"}],
        "temperature": 0.2, "max_tokens": 64 + 60 * len(lines), "response_format": lines_schema(len(lines)),
    }


def lyrics_request(lines, *, source, target):
    system = (f"You translate song lyrics into {lang_name(target)}. Keep each line's meaning and feeling; keep it singable and short; names unchanged. "
              'Translate every line, in order. Reply with JSON only: {"lines": ["…"]}, one string per input line.')
    return {"messages": [{"role": "system", "content": system}, {"role": "user", "content": numbered(lines)}],
            "temperature": 0.2, "max_tokens": 64 + 60 * len(lines), "response_format": lines_schema(len(lines))}


def text_request(text, *, source, target):
    system = (f"You translate chat messages between two people who are watching a film together. Translate into {lang_name(target, chat=True)}. "
              "Keep the tone, emoji, names and any slang feel. No notes. Reply with JSON only: {\"text\": \"…\"}.")
    return {"messages": [{"role": "system", "content": system}, {"role": "user", "content": str(text)[:2000]}],
            "temperature": 0.3, "max_tokens": 400, "response_format": {"type": "json_object"}}


def explain_request(line, context, *, target="en"):
    """'Explain this line' (RFC 0001): for a learner, in their language."""
    reader = "English" if target != "zh" else "Simplified Chinese"
    system = (f"You help someone learning a language understand one line from a film they are watching with their partner. "
              f"Answer in {reader}, briefly (under 120 words): what the line means, any slang or cultural note, "
              "and for Chinese words their pinyin. Plain text, no headings.")
    ctx = ("Lines just before it:\n" + "\n".join(str(c)[:200] for c in context[-3:]) + "\n\n") if context else ""
    return {"messages": [{"role": "system", "content": system}, {"role": "user", "content": f"{ctx}The line: {str(line)[:500]}"}],
            "temperature": 0.4, "max_tokens": 300}
