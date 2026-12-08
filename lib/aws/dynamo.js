// lib/aws/dynamo.js — a small, structured interface to one DynamoDB table
// (PK/SK keys; the local index "byTime" sorts by `ts`). The tests use the
// in-memory fake with the same interface (tests/fixtures/fakeaws).
//
//   get(pk, sk)                          → item | null
//   put(item, { condition })             → { ok, reason? }
//   update(pk, sk, { set, add, remove, condition }) → { ok, item?, reason? }
//   query(pk, { prefix, index, desc, limit }) → items
//   delete(pk, sk, { condition })        → { ok, reason? }
//   batchWrite({ puts, deletes })        → nothing (retries unprocessed)
//
// Conditions are structured, not expression strings, so the fake can apply
// them exactly: { notExists: true } | { exists: true } |
// { equals: { attr: value } } | { atLeast: { attr: number } }.
function buildCondition(c, names, values) {
  if (!c) return undefined;
  const parts = [];
  if (c.notExists) parts.push('attribute_not_exists(PK)');
  if (c.exists) parts.push('attribute_exists(PK)');
  let i = 0;
  for (const [k, v] of Object.entries(c.equals || {})) { names[`#c${i}`] = k; values[`:c${i}`] = v; parts.push(`#c${i} = :c${i}`); i++; }
  for (const [k, v] of Object.entries(c.atLeast || {})) { names[`#c${i}`] = k; values[`:c${i}`] = v; parts.push(`#c${i} >= :c${i}`); i++; }
  return parts.length ? parts.join(' AND ') : undefined;
}

function makeDynamo({ table, region, client = null }) {
  let doc = client;
  const lib = () => require('@aws-sdk/lib-dynamodb');
  const getDoc = () => {
    if (!doc) {
      const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
      doc = lib().DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
    }
    return doc;
  };
  const conditionFailed = (err) => err && (err.name === 'ConditionalCheckFailedException' || err.name === 'TransactionCanceledException');
  const clean = (o) => (Object.keys(o).length ? o : undefined);

  return {
    table,
    async get(pk, sk, { consistent = false } = {}) {
      const r = await getDoc().send(new (lib().GetCommand)({ TableName: table, Key: { PK: pk, SK: sk }, ConsistentRead: consistent }));
      return r.Item || null;
    },
    async put(item, { condition } = {}) {
      const names = {}; const values = {};
      const ConditionExpression = buildCondition(condition, names, values);
      try {
        await getDoc().send(new (lib().PutCommand)({ TableName: table, Item: item, ConditionExpression, ExpressionAttributeNames: ConditionExpression ? clean(names) : undefined, ExpressionAttributeValues: ConditionExpression ? clean(values) : undefined }));
        return { ok: true };
      } catch (err) { if (conditionFailed(err)) return { ok: false, reason: 'condition' }; throw err; }
    },
    async update(pk, sk, { set = {}, add = {}, remove = [], condition } = {}) {
      const names = {}; const values = {}; const sets = []; const adds = []; const rems = [];
      let i = 0;
      for (const [k, v] of Object.entries(set)) { if (v === undefined) continue; names[`#s${i}`] = k; values[`:s${i}`] = v; sets.push(`#s${i} = :s${i}`); i++; }
      for (const [k, v] of Object.entries(add)) { names[`#a${i}`] = k; values[`:a${i}`] = v; adds.push(`#a${i} :a${i}`); i++; }
      for (const k of remove) { names[`#r${i}`] = k; rems.push(`#r${i}`); i++; }
      const expr = [sets.length ? `SET ${sets.join(', ')}` : '', adds.length ? `ADD ${adds.join(', ')}` : '', rems.length ? `REMOVE ${rems.join(', ')}` : ''].filter(Boolean).join(' ');
      const ConditionExpression = buildCondition(condition, names, values);
      try {
        const r = await getDoc().send(new (lib().UpdateCommand)({ TableName: table, Key: { PK: pk, SK: sk }, UpdateExpression: expr, ConditionExpression, ExpressionAttributeNames: clean(names), ExpressionAttributeValues: clean(values), ReturnValues: 'ALL_NEW' }));
        return { ok: true, item: r.Attributes || null };
      } catch (err) { if (conditionFailed(err)) return { ok: false, reason: 'condition' }; throw err; }
    },
    async query(pk, { prefix = null, index = null, desc = false, limit = 0 } = {}) {
      const names = { '#pk': 'PK' }; const values = { ':pk': pk };
      let KeyConditionExpression = '#pk = :pk';
      if (prefix !== null && !index) { names['#sk'] = 'SK'; values[':p'] = prefix; KeyConditionExpression += ' AND begins_with(#sk, :p)'; }
      const out = []; let ExclusiveStartKey;
      do {
        const r = await getDoc().send(new (lib().QueryCommand)({ TableName: table, IndexName: index || undefined, KeyConditionExpression, ExpressionAttributeNames: names, ExpressionAttributeValues: values, ScanIndexForward: !desc, ExclusiveStartKey, Limit: limit ? Math.min(1000, limit - out.length) : undefined }));
        for (const it of r.Items || []) out.push(it);
        ExclusiveStartKey = r.LastEvaluatedKey;
      } while (ExclusiveStartKey && (!limit || out.length < limit));
      return out;
    },
    async delete(pk, sk, { condition } = {}) {
      const names = {}; const values = {};
      const ConditionExpression = buildCondition(condition, names, values);
      try {
        await getDoc().send(new (lib().DeleteCommand)({ TableName: table, Key: { PK: pk, SK: sk }, ConditionExpression, ExpressionAttributeNames: ConditionExpression ? clean(names) : undefined, ExpressionAttributeValues: ConditionExpression ? clean(values) : undefined }));
        return { ok: true };
      } catch (err) { if (conditionFailed(err)) return { ok: false, reason: 'condition' }; throw err; }
    },
    async batchWrite({ puts = [], deletes = [] } = {}) {
      const reqs = [...puts.map((Item) => ({ PutRequest: { Item } })), ...deletes.map(([pk, sk]) => ({ DeleteRequest: { Key: { PK: pk, SK: sk } } }))];
      for (let i = 0; i < reqs.length; i += 25) {
        let batch = { [table]: reqs.slice(i, i + 25) };
        for (let attempt = 0; attempt < 6 && batch && batch[table] && batch[table].length; attempt++) {
          const r = await getDoc().send(new (lib().BatchWriteCommand)({ RequestItems: batch }));
          batch = r.UnprocessedItems && Object.keys(r.UnprocessedItems).length ? r.UnprocessedItems : null;
          if (batch) await new Promise((res) => setTimeout(res, 50 * 2 ** attempt));
        }
      }
    },
  };
}
module.exports = { makeDynamo, buildCondition };
