"""vLLM's OpenAI-compatible API (the sidecar on localhost:8000)."""
import json


class Vllm:
    def __init__(self, base_url, model, client=None):
        self.base, self.model = base_url.rstrip("/"), model
        self._client = client

    def client(self):
        if self._client is None:
            import httpx
            self._client = httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=5.0))
        return self._client

    async def ready(self):
        try:
            r = await self.client().get(f"{self.base}/v1/models", timeout=3)
            return r.status_code == 200 and any(m.get("id") == self.model for m in r.json().get("data", []))
        except Exception:  # noqa: BLE001 — not up yet
            return False

    async def chat(self, body):
        r = await self.client().post(f"{self.base}/v1/chat/completions", json={"model": self.model, **body})
        r.raise_for_status()
        d = r.json()
        return {"content": d["choices"][0]["message"].get("content") or "", "usage": d.get("usage") or {}}

    async def stream(self, body):
        payload = {"model": self.model, **body, "stream": True, "stream_options": {"include_usage": True}}
        async with self.client().stream("POST", f"{self.base}/v1/chat/completions", json=payload) as r:
            r.raise_for_status()
            async for line in r.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                d = json.loads(data)
                if d.get("usage"):
                    yield {"usage": d["usage"]}
                for c in d.get("choices") or []:
                    t = (c.get("delta") or {}).get("content")
                    if t:
                        yield {"text": t}
