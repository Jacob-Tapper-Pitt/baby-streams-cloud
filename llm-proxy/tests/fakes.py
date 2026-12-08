"""Stand-ins: the usage table (the same semantics as the Node fake) and vLLM."""
import copy
import json


class FakeTable:
    def __init__(self):
        self.rows = {}

    def _ok(self, item, c):
        if not c:
            return True
        if c.get("notExists") and item is not None:
            return False
        for k, v in (c.get("atLeast") or {}).items():
            if item is None or not (float(item.get(k, 0)) >= v):
                return False
        return True

    def update(self, pk, sk, add=None, set=None, condition=None):  # noqa: A002
        cur = self.rows.get((pk, sk))
        if not self._ok(cur, condition):
            return False
        nxt = copy.deepcopy(cur) if cur else {"PK": pk, "SK": sk}
        for k, v in (set or {}).items():
            nxt[k] = v
        for k, v in (add or {}).items():
            nxt[k] = nxt.get(k, 0) + v
        self.rows[(pk, sk)] = nxt
        return True

    def put(self, item, condition=None):
        if not self._ok(self.rows.get((item["PK"], item["SK"])), condition):
            return False
        self.rows[(item["PK"], item["SK"])] = copy.deepcopy(item)
        return True

    def get(self, pk, sk):
        return copy.deepcopy(self.rows.get((pk, sk)))

    def query(self, pk, prefix):
        return [copy.deepcopy(v) for (p, s), v in sorted(self.rows.items()) if p == pk and s.startswith(prefix)]


class FakeVllm:
    def __init__(self, answer=None, usage=(50, 20), fail=False):
        self.answer, self.usage, self.fail, self.calls = answer, usage, fail, []

    async def chat(self, body):
        self.calls.append(body)
        if self.fail:
            raise RuntimeError("vLLM is down")
        content = self.answer(body) if callable(self.answer) else self.answer
        return {"content": content, "usage": {"prompt_tokens": self.usage[0], "completion_tokens": self.usage[1]}}

    async def stream(self, body):
        self.calls.append(body)
        if self.fail:
            raise RuntimeError("vLLM is down")
        for t in ["This ", "means ", "hello."]:
            yield {"text": t}
        yield {"usage": {"prompt_tokens": self.usage[0], "completion_tokens": self.usage[1]}}


def subtitle_answer(body):
    n = body["response_format"]["json_schema"]["schema"]["properties"]["lines"]["minItems"]
    return json.dumps({"lines": [f"第{i + 1}行" for i in range(n)]})
