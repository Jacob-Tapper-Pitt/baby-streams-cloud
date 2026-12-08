"""The proxy's work, without the web framework (so it's tested as is):
reserve tokens → wait for a turn → ask vLLM → check the answer → settle the
tokens → metrics (counts and times only; never any text)."""
import time

from .checks import estimate_tokens, parse_lines, parse_text
from .metrics import emf
from .prompts import explain_request, lyrics_request, subtitles_request, text_request
from .quota import QuotaExceeded  # noqa: F401  (re-exported for main.py)
from .scheduler import Slot


class Service:
    def __init__(self, vllm, meter, scheduler, *, metrics=emf, namespace="BabyStreams", clock=time.monotonic):
        self.vllm, self.meter, self.scheduler = vllm, meter, scheduler
        self.metrics, self.namespace, self.clock = metrics, namespace, clock

    def _emit(self, feature, **m):
        self.metrics(m, {"Feature": feature}, namespace=self.namespace)

    async def complete(self, tenant, feature, body, *, timeout=None):
        reservation = self.meter.reserve(tenant, estimate_tokens(body))
        start = self.clock()
        try:
            async with Slot(self.scheduler, feature, tenant, timeout):
                waited = self.clock() - start
                res = await self.vllm.chat(body)
        except BaseException:
            self.meter.release(reservation)
            raise
        usage = res.get("usage") or {}
        tokens = int(usage.get("prompt_tokens", 0)) + int(usage.get("completion_tokens", 0))
        self.meter.settle(reservation, tokens, feature)
        self._emit(feature, Tokens=tokens, QueueWaitMs=int(waited * 1000), LatencyMs=int((self.clock() - start) * 1000))
        return res.get("content") or ""

    async def translate(self, tenant, mode, p):
        target = p.get("target", "zh")
        if mode == "subtitles":
            lines = [str(x) for x in p.get("lines", [])][:60]
            if not lines:
                return {"ok": False, "error": "no_lines"}
            out = parse_lines(await self.complete(tenant, "subtitles", subtitles_request(lines, [str(c) for c in p.get("context", [])][:6], source=p.get("source", "en"), target=target)), len(lines), target)
            return {"ok": True, "lines": out} if out else {"ok": False, "error": "bad_output"}
        if mode == "lyrics":
            lines = [str(x) for x in p.get("lines", [])][:80]
            out = parse_lines(await self.complete(tenant, "lyrics", lyrics_request(lines, source=p.get("source"), target=target)), len(lines), target)
            return {"ok": True, "lines": out} if out else {"ok": False, "error": "bad_output"}
        if mode == "text":
            out = parse_text(await self.complete(tenant, "chat", text_request(p.get("text", ""), source=p.get("source"), target=target), timeout=p.get("timeoutSeconds", 15)), target)
            return {"ok": True, "text": out} if out else {"ok": False, "error": "bad_output"}
        return {"ok": False, "error": "bad_mode"}

    async def chat(self, tenant, messages, *, temperature=0.1, max_tokens=400, timeout=15):
        """Core's chat translator (its own prompt and checks): plain text back."""
        body = {"messages": messages[-12:], "temperature": temperature, "max_tokens": min(int(max_tokens), 800)}
        return await self.complete(tenant, "chat", body, timeout=timeout)

    async def explain(self, tenant, line, context, target):
        """'Explain this line', streamed: yields text pieces; tokens settled at the end."""
        body = explain_request(line, context, target=target)
        reservation = self.meter.reserve(tenant, estimate_tokens(body))
        start = self.clock()
        tokens = 0
        first = None
        try:
            async with Slot(self.scheduler, "explain", tenant, 30):
                async for piece in self.vllm.stream(body):
                    if "usage" in piece:
                        u = piece["usage"]
                        tokens = int(u.get("prompt_tokens", 0)) + int(u.get("completion_tokens", 0))
                    elif piece.get("text"):
                        if first is None:
                            first = self.clock() - start
                        yield piece["text"]
        except BaseException:
            self.meter.release(reservation)
            raise
        self.meter.settle(reservation, tokens, "explain")
        self._emit("explain", Tokens=tokens, TimeToFirstTokenMs=int((first or 0) * 1000), LatencyMs=int((self.clock() - start) * 1000))
