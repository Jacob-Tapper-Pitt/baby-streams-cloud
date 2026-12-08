"""Who goes next to the model (RFC 0001): chat first, then explanations,
then lyrics and subtitle batches; at most `concurrency` at once (vLLM's
batch), at most `per_tenant` for any one owner, so a whole film's subtitles
never starve someone's chat. A request still waiting at its deadline is
dropped (the caller falls back to Amazon Translate)."""
import asyncio
import heapq
import itertools
import time

PRIORITY = {"chat": 0, "explain": 1, "lyrics": 2, "text": 0, "subtitles": 3}


class Deadline(Exception):
    pass


class Scheduler:
    def __init__(self, concurrency=8, per_tenant=4, clock=time.monotonic):
        self.concurrency = concurrency
        self.per_tenant = per_tenant
        self.clock = clock
        self.running = 0
        self.by_tenant = {}
        self.heap = []
        self.seq = itertools.count()

    def _can(self, tenant):
        return self.running < self.concurrency and self.by_tenant.get(tenant, 0) < self.per_tenant

    def _wake(self):
        # The best waiting request whose owner is under its cap goes next.
        skipped = []
        while self.heap and self.running < self.concurrency:
            prio, seq, tenant, fut, deadline = heapq.heappop(self.heap)
            if fut.done():
                continue
            if deadline is not None and self.clock() > deadline:
                fut.set_exception(Deadline())
                continue
            if self.by_tenant.get(tenant, 0) >= self.per_tenant:
                skipped.append((prio, seq, tenant, fut, deadline))
                continue
            self.running += 1
            self.by_tenant[tenant] = self.by_tenant.get(tenant, 0) + 1
            fut.set_result(True)
        for item in skipped:
            heapq.heappush(self.heap, item)

    async def acquire(self, kind, tenant, timeout=None):
        loop = asyncio.get_running_loop()
        fut = loop.create_future()
        deadline = None if timeout is None else self.clock() + timeout
        heapq.heappush(self.heap, (PRIORITY.get(kind, 3), next(self.seq), tenant, fut, deadline))
        self._wake()
        try:
            if timeout is None:
                await fut
            else:
                await asyncio.wait_for(asyncio.shield(fut), timeout)
        except asyncio.TimeoutError:
            if fut.done() and not fut.cancelled() and fut.exception() is None:
                return  # granted at the last moment
            fut.cancel()
            raise Deadline()
        return

    def release(self, tenant):
        self.running -= 1
        n = self.by_tenant.get(tenant, 1) - 1
        if n <= 0:
            self.by_tenant.pop(tenant, None)
        else:
            self.by_tenant[tenant] = n
        self._wake()

    def waiting(self):
        return sum(1 for item in self.heap if not item[3].done())


class Slot:
    """async with Slot(scheduler, kind, tenant, timeout): …"""

    def __init__(self, scheduler, kind, tenant, timeout=None):
        self.s, self.kind, self.tenant, self.timeout = scheduler, kind, tenant, timeout

    async def __aenter__(self):
        await self.s.acquire(self.kind, self.tenant, self.timeout)
        return self

    async def __aexit__(self, *exc):
        self.s.release(self.tenant)
        return False
