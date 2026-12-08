"""The llm-proxy's web side (FastAPI; RFC 0001):

  GET  /healthz                 200 once vLLM has the model loaded (the ALB's health check)
  POST /internal/translate      core and the worker: subtitles, lyrics, a chat message
  POST /internal/chat           core's chat translator (its own prompt)
  POST /api/v1/llm/explain      the browser, through API Gateway: streamed (SSE)
  GET  /api/v1/usage            the browser, through API Gateway: this month's tokens

/internal/* needs X-BS-Internal (core's and the worker's shared secret).
/api/v1/* takes the owner from API Gateway's X-BS-Tenant, accepted only with
X-BS-Origin-Verify. Errors: 400 bad body, 401 who, 429 out of tokens, 503 busy
or the model isn't up (callers fall back to Amazon Translate).
"""
import hmac
import json
import re

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

from .config import Config
from .dynamo import UsageTable
from .quota import Meter, QuotaExceeded
from .scheduler import Deadline, Scheduler
from .service import Service
from .vllm import Vllm

cfg = Config()
vllm = Vllm(cfg.vllm_url, cfg.model)
service = Service(vllm, Meter(UsageTable(cfg.table_usage, cfg.region), cfg.monthly_quota), Scheduler(cfg.concurrency, cfg.per_tenant), namespace=cfg.metrics_namespace)
app = FastAPI(title="Baby Streams llm-proxy", docs_url=None, redoc_url=None, openapi_url=None)
SUB = re.compile(r"^[A-Za-z0-9-]{1,64}$")


def _same(a, b):
    return bool(a) and bool(b) and hmac.compare_digest(str(a), str(b))


def internal(req: Request):
    return _same(req.headers.get("x-bs-internal"), cfg.internal_secret)


def gateway_tenant(req: Request):
    t = req.headers.get("x-bs-tenant", "")
    return t if _same(req.headers.get("x-bs-origin-verify"), cfg.origin_secret) and SUB.match(t) else None


def err(status, error, **extra):
    headers = {"Retry-After": "3600"} if status == 429 else {"Retry-After": "5"} if status == 503 else None
    return JSONResponse({"ok": False, "error": error, **extra}, status_code=status, headers=headers)


@app.get("/healthz")
async def healthz():
    return {"ok": True, "model": cfg.model} if await vllm.ready() else err(503, "model_loading")


async def guarded(fn):
    try:
        return await fn()
    except QuotaExceeded:
        return err(429, "quota_exceeded")
    except Deadline:
        return err(503, "busy")
    except Exception as e:  # noqa: BLE001 — vLLM down or answering badly
        print(json.dumps({"level": "error", "msg": "llm call failed", "kind": type(e).__name__}))
        return err(503, "model_unavailable")


@app.post("/internal/translate")
async def translate(req: Request):
    if not internal(req):
        return err(401, "internal_only")
    body = await req.json()
    tenant = str(body.get("tenantId") or "system")
    if not SUB.match(tenant) and tenant != "system":
        return err(400, "bad_tenant")
    return await guarded(lambda: service.translate(tenant, str(body.get("mode", "")), body))


@app.post("/internal/chat")
async def chat(req: Request):
    if not internal(req):
        return err(401, "internal_only")
    body = await req.json()
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        return err(400, "bad_messages")

    async def go():
        text = await service.chat(str(body.get("tenantId") or "system"), messages, temperature=float(body.get("temperature", 0.1)), max_tokens=int(body.get("maxTokens", 400)), timeout=float(body.get("timeoutSeconds", 15)))
        return {"ok": True, "text": text}
    return await guarded(go)


@app.post("/api/v1/llm/explain")
async def explain(req: Request):
    tenant = gateway_tenant(req)
    if not tenant:
        return err(401, "sign_in_required")
    body = await req.json()
    line = str(body.get("line", "")).strip()
    if not line or len(line) > 500:
        return err(400, "bad_line")
    context = [str(c) for c in body.get("context", [])][:3] if isinstance(body.get("context"), list) else []
    target = "zh" if body.get("target") == "zh" else "en"
    gen = service.explain(tenant, line, context, target)
    try:
        first = await gen.__anext__()  # quota and the model's first words before the 200
    except StopAsyncIteration:
        first = ""
    except QuotaExceeded:
        return err(429, "quota_exceeded")
    except Deadline:
        return err(503, "busy")
    except Exception:  # noqa: BLE001
        return err(503, "model_unavailable")

    async def sse():
        if first:
            yield f"data: {json.dumps({'t': first}, ensure_ascii=False)}\n\n"
        try:
            async for piece in gen:
                yield f"data: {json.dumps({'t': piece}, ensure_ascii=False)}\n\n"
            yield "data: {\"done\": true}\n\n"
        except Exception:  # noqa: BLE001
            yield "data: {\"error\": \"model_unavailable\"}\n\n"
    return StreamingResponse(sse(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.get("/api/v1/usage")
async def usage(req: Request):
    tenant = gateway_tenant(req)
    if not tenant:
        return err(401, "sign_in_required")
    return {"ok": True, **service.meter.usage(tenant)}
