"""Token metering in bs-usage (RFC 0001, "Data Model").

  TENANT#<id> / MONTH#2026-11              remaining, used, reserved, requests, quota
                                           (GSI1PK = MONTH#2026-11 for the operator's top list)
  TENANT#<id> / DAY#2026-11-03#<feature>   tokens, requests

DynamoDB's conditions compare but can't add, so the month item keeps a
`remaining` number: a reservation subtracts the estimate only if that much is
left (one conditional update; atomic under concurrency), and the settlement
gives back the difference once the real count is known. A tenant can't go
over its quota by more than one request's estimate.

`table` is anything with update(pk, sk, set=…, add=…, condition=…) → bool
and get(pk, sk) / query(pk, prefix): the boto3 adapter in dynamo.py, or the
tests' fake (the same shape as the Node fakes)."""
import datetime


class QuotaExceeded(Exception):
    pass


def month_key(now):
    return now.strftime("MONTH#%Y-%m")


def day_key(now, feature):
    return now.strftime("DAY#%Y-%m-%d#") + feature


class Meter:
    def __init__(self, table, monthly_quota, now=lambda: datetime.datetime.now(datetime.timezone.utc)):
        self.table = table
        self.quota = monthly_quota
        self.now = now

    def reserve(self, tenant, estimate):
        pk = f"TENANT#{tenant}"
        sk = month_key(self.now())
        for _ in range(2):
            if self.table.update(pk, sk, add={"remaining": -estimate, "reserved": estimate}, condition={"atLeast": {"remaining": estimate}}):
                return {"pk": pk, "sk": sk, "estimate": estimate}
            if self.table.get(pk, sk) is not None:
                raise QuotaExceeded()
            # A new month (or a new owner): its item, with the full quota.
            self.table.put({"PK": pk, "SK": sk, "remaining": self.quota, "used": 0, "reserved": 0, "requests": 0, "quota": self.quota, "GSI1PK": sk}, condition={"notExists": True})
        raise QuotaExceeded()

    def settle(self, r, actual, feature):
        actual = max(0, int(actual))
        self.table.update(r["pk"], r["sk"], add={"remaining": r["estimate"] - actual, "reserved": -r["estimate"], "used": actual, "requests": 1})
        self.table.update(r["pk"], day_key(self.now(), feature), add={"tokens": actual, "requests": 1})

    def release(self, r):
        self.table.update(r["pk"], r["sk"], add={"remaining": r["estimate"], "reserved": -r["estimate"]})

    def usage(self, tenant):
        pk = f"TENANT#{tenant}"
        now = self.now()
        m = self.table.get(pk, month_key(now)) or {}
        days = self.table.query(pk, now.strftime("DAY#%Y-%m-"))
        by_feature = {}
        for d in days:
            f = d["SK"].split("#", 2)[2]
            by_feature[f] = by_feature.get(f, 0) + int(d.get("tokens", 0))
        return {
            "month": now.strftime("%Y-%m"), "quota": int(m.get("quota", self.quota)),
            "used": int(m.get("used", 0)), "remaining": int(m.get("remaining", self.quota)),
            "requests": int(m.get("requests", 0)), "byFeature": by_feature,
            "days": [{"day": d["SK"][4:14], "feature": d["SK"].split("#", 2)[2], "tokens": int(d.get("tokens", 0))} for d in days],
        }
