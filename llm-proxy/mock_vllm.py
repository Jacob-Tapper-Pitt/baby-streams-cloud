"""A stand-in for vLLM on the local stack (the default; `--profile vllm`
runs the real one on the CPU). OpenAI-compatible enough for the llm-proxy:
/v1/models, /v1/chat/completions (with structured output for line lists, and
streaming). Standard library only."""
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL = "Qwen/Qwen2.5-1.5B-Instruct"


def answer(body):
    rf = body.get("response_format") or {}
    if rf.get("type") == "json_schema":
        n = rf["json_schema"]["schema"]["properties"]["lines"]["minItems"]
        user = body["messages"][-1]["content"]
        lines = re.findall(r"^\d+\. (.*)$", user, re.M)[-n:]
        return json.dumps({"lines": [f"（模拟）{l}" for l in lines] + ["（模拟）"] * (n - len(lines))}, ensure_ascii=False)
    if rf.get("type") == "json_object":
        return json.dumps({"text": "（模拟翻译）" + body["messages"][-1]["content"][:200]}, ensure_ascii=False)
    return "This is the local mock model: it repeats that the line was: " + body["messages"][-1]["content"][:200]


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        if self.path == "/v1/models":
            return self._json(200, {"data": [{"id": MODEL}]})
        self._json(404, {})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        text = answer(body)
        usage = {"prompt_tokens": sum(len(str(m.get("content", ""))) for m in body.get("messages", [])) // 3, "completion_tokens": len(text) // 3}
        if body.get("stream"):
            self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.end_headers()
            for w in text.split(" "):
                self.wfile.write(f"data: {json.dumps({'choices': [{'delta': {'content': w + ' '}}]})}\n\n".encode()); self.wfile.flush()
            self.wfile.write(f"data: {json.dumps({'choices': [], 'usage': usage})}\n\ndata: [DONE]\n\n".encode())
            return
        self._json(200, {"choices": [{"message": {"content": text}}], "usage": usage})


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8000), H).serve_forever()
