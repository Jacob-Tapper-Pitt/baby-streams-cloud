"""bs-usage through boto3, in the small shape quota.Meter uses (the same
structured conditions as the Node wrapper, lib/aws/dynamo.js)."""


class UsageTable:
    def __init__(self, table_name, region):
        import boto3
        self.t = boto3.resource("dynamodb", region_name=region).Table(table_name)
        from botocore.exceptions import ClientError
        self.ClientError = ClientError

    def _cond(self, c, names, values):
        parts = []
        if not c:
            return None
        if c.get("notExists"):
            parts.append("attribute_not_exists(PK)")
        for i, (k, v) in enumerate((c.get("atLeast") or {}).items()):
            names[f"#c{i}"] = k; values[f":c{i}"] = v; parts.append(f"#c{i} >= :c{i}")
        return " AND ".join(parts) or None

    def update(self, pk, sk, add=None, set=None, condition=None):  # noqa: A002
        names, values, sets, adds = {}, {}, [], []
        for i, (k, v) in enumerate((set or {}).items()):
            names[f"#s{i}"] = k; values[f":s{i}"] = v; sets.append(f"#s{i} = :s{i}")
        for i, (k, v) in enumerate((add or {}).items()):
            names[f"#a{i}"] = k; values[f":a{i}"] = v; adds.append(f"#a{i} :a{i}")
        expr = " ".join(x for x in [("SET " + ", ".join(sets)) if sets else "", ("ADD " + ", ".join(adds)) if adds else ""] if x)
        kw = {"Key": {"PK": pk, "SK": sk}, "UpdateExpression": expr, "ExpressionAttributeNames": names, "ExpressionAttributeValues": values}
        cond = self._cond(condition, names, values)
        if cond:
            kw["ConditionExpression"] = cond
        try:
            self.t.update_item(**kw)
            return True
        except self.ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise

    def put(self, item, condition=None):
        names, values = {}, {}
        kw = {"Item": item}
        cond = self._cond(condition, names, values)
        if cond:
            kw["ConditionExpression"] = cond
        try:
            self.t.put_item(**kw)
            return True
        except self.ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise

    def get(self, pk, sk):
        return self.t.get_item(Key={"PK": pk, "SK": sk}).get("Item")

    def query(self, pk, prefix):
        from boto3.dynamodb.conditions import Key
        r = self.t.query(KeyConditionExpression=Key("PK").eq(pk) & Key("SK").begins_with(prefix))
        return r.get("Items", [])
