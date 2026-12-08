import asyncio
import datetime
import io
import json
import unittest

from app.checks import estimate_tokens, parse_lines, parse_text
from app.metrics import emf
from app.prompts import lines_schema, subtitles_request
from app.quota import Meter, QuotaExceeded
from app.scheduler import Deadline, Scheduler, Slot
from app.service import Service
from tests.fakes import FakeTable, FakeVllm, subtitle_answer

NOW = lambda: datetime.datetime(2026, 11, 3, 12, 0, tzinfo=datetime.timezone.utc)  # noqa: E731


def run(coro):
    return asyncio.run(coro)


class Checks(unittest.TestCase):
    def test_lines_exact_count_language_and_numbering(self):
        self.assertEqual(parse_lines(json.dumps({"lines": ["1. 你好", "再见"]}), 2, "zh"), ["你好", "再见"])
        self.assertIsNone(parse_lines(json.dumps({"lines": ["你好"]}), 2, "zh"), "wrong count")
        self.assertIsNone(parse_lines(json.dumps({"lines": ["hello", "bye", "ok", "你好"]}), 4, "zh"), "mostly not Chinese")
        self.assertIsNone(parse_lines("not json", 1, "zh"))
        self.assertEqual(parse_text(json.dumps({"text": " 吃了吗 "}), "zh"), "吃了吗")
        self.assertIsNone(parse_text(json.dumps({"text": "did you eat"}), "zh"))

    def test_structured_output_asks_for_exactly_n_lines(self):
        s = lines_schema(3)["json_schema"]["schema"]["properties"]["lines"]
        self.assertEqual((s["minItems"], s["maxItems"]), (3, 3))
        body = subtitles_request(["Hi.", "Bye."], ["Earlier."])
        self.assertIn("Earlier lines, for context only", body["messages"][1]["content"])
        self.assertGreater(estimate_tokens(body), body["max_tokens"])


class Scheduling(unittest.TestCase):
    def test_chat_goes_before_waiting_subtitles_and_one_owner_cannot_take_every_slot(self):
        async def go():
            s = Scheduler(concurrency=1, per_tenant=1)
            order = []
            hold = asyncio.Event()

            async def job(kind, tenant, name):
                async with Slot(s, kind, tenant):
                    order.append(name)
                    if name == "first":
                        await hold.wait()
            first = asyncio.create_task(job("subtitles", "a", "first"))
            await asyncio.sleep(0)
            waiting = [asyncio.create_task(job("subtitles", "a", "subs-2")), asyncio.create_task(job("subtitles", "b", "subs-b")), asyncio.create_task(job("chat", "c", "chat"))]
            await asyncio.sleep(0)
            hold.set()
            await asyncio.gather(first, *waiting)
            return order
        order = run(go())
        self.assertEqual(order[0], "first")
        self.assertEqual(order[1], "chat", "chat jumps the subtitle queue")

    def test_a_request_still_waiting_at_its_deadline_is_dropped(self):
        async def go():
            s = Scheduler(concurrency=1, per_tenant=1)
            hold = asyncio.Event()

            async def blocker():
                async with Slot(s, "subtitles", "a"):
                    await hold.wait()
            b = asyncio.create_task(blocker())
            await asyncio.sleep(0)
            with self.assertRaises(Deadline):
                async with Slot(s, "chat", "b", timeout=0.05):
                    pass
            hold.set()
            await b
            self.assertEqual(s.running, 0)
        run(go())


class Quota(unittest.TestCase):
    def test_reserve_settle_refund_and_the_limit(self):
        t = FakeTable()
        m = Meter(t, monthly_quota=1000, now=NOW)
        r = m.reserve("t1", 300)
        month = t.get("TENANT#t1", "MONTH#2026-11")
        self.assertEqual((month["remaining"], month["reserved"]), (700, 300))
        self.assertEqual(month["GSI1PK"], "MONTH#2026-11")
        m.settle(r, 120, "chat")
        month = t.get("TENANT#t1", "MONTH#2026-11")
        self.assertEqual((month["remaining"], month["reserved"], month["used"], month["requests"]), (880, 0, 120, 1))
        self.assertEqual(t.get("TENANT#t1", "DAY#2026-11-03#chat")["tokens"], 120)
        with self.assertRaises(QuotaExceeded):
            m.reserve("t1", 900)
        r2 = m.reserve("t1", 800)
        m.release(r2)
        self.assertEqual(t.get("TENANT#t1", "MONTH#2026-11")["remaining"], 880, "released on failure")
        u = m.usage("t1")
        self.assertEqual((u["used"], u["remaining"], u["byFeature"]), (120, 880, {"chat": 120}))


class ServiceTests(unittest.TestCase):
    def make(self, vllm, quota=100000):
        lines = []
        out = io.StringIO()
        svc = Service(vllm, Meter(FakeTable(), quota, now=NOW), Scheduler(), metrics=lambda m, d, namespace: lines.append(emf(m, d, namespace=namespace, out=out)))
        return svc, lines

    def test_subtitles_translated_metered_and_measured_never_logged(self):
        v = FakeVllm(answer=subtitle_answer)
        svc, lines = self.make(v)
        r = run(svc.translate("t1", "subtitles", {"lines": ["Hello.", "Goodbye."], "context": ["Earlier."], "target": "zh"}))
        self.assertEqual(r, {"ok": True, "lines": ["第1行", "第2行"]})
        self.assertEqual(svc.meter.usage("t1")["used"], 70)
        self.assertEqual(lines[-1]["Tokens"], 70)
        self.assertNotIn("Hello", json.dumps(lines), "no text in metrics")

    def test_a_bad_answer_is_an_error_and_the_caller_falls_back(self):
        svc, _ = self.make(FakeVllm(answer=json.dumps({"lines": ["only one"]})))
        self.assertEqual(run(svc.translate("t1", "subtitles", {"lines": ["a", "b"]})), {"ok": False, "error": "bad_output"})

    def test_out_of_tokens_means_no_model_call(self):
        v = FakeVllm(answer=subtitle_answer)
        svc, _ = self.make(v, quota=10)
        with self.assertRaises(QuotaExceeded):
            run(svc.translate("t1", "subtitles", {"lines": ["Hello."]}))
        self.assertEqual(v.calls, [])

    def test_model_down_releases_the_reservation(self):
        svc, _ = self.make(FakeVllm(fail=True))
        with self.assertRaises(RuntimeError):
            run(svc.chat("t1", [{"role": "user", "content": "hi"}]))
        u = svc.meter.usage("t1")
        self.assertEqual((u["used"], u["remaining"]), (0, 100000))

    def test_explain_streams_pieces_then_settles(self):
        svc, lines = self.make(FakeVllm(usage=(40, 10)))

        async def collect():
            return [p async for p in svc.explain("t1", "你吃饭了吗？", [], "en")]
        self.assertEqual("".join(run(collect())), "This means hello.")
        self.assertEqual(svc.meter.usage("t1")["byFeature"], {"explain": 50})
        self.assertIn("TimeToFirstTokenMs", lines[-1])


if __name__ == "__main__":
    unittest.main()
