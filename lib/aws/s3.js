// lib/aws/s3.js — one bucket: small objects, presigned URLs, and the
// multipart uploads the owner's browser sends videos with (RFC 0001).
//
//   getBuffer(key) / getText(key) / getJson(key)  → value | null (missing)
//   put(key, body, { contentType, cacheControl })
//   delete(key) · list(prefix) → [{ key, size }] · head(key) → { size } | null
//   presignGet(key, { expires }) · presignPut(key, { contentType, expires })
//   multipart: start(key, contentType) → uploadId · partUrl(key, id, n)
//              parts(key, id) → [{ n, etag, size }] · complete(key, id, parts) · abort(key, id)
function makeS3({ bucket, region, forcePathStyle = false, publicEndpoint = '', client = null }) {
  let s3 = client; let signer = null;
  const sdk = () => require('@aws-sdk/client-s3');
  const get = () => { if (!s3) s3 = new (sdk().S3Client)({ region, forcePathStyle }); return s3; };
  // Presigned URLs are signed for the address the browser will use.
  const getSigner = () => {
    if (!signer) signer = publicEndpoint ? new (sdk().S3Client)({ region, forcePathStyle, endpoint: publicEndpoint }) : get();
    return signer;
  };
  const presign = (cmd, expires) => require('@aws-sdk/s3-request-presigner').getSignedUrl(getSigner(), cmd, { expiresIn: expires });
  const missing = (err) => err && (err.name === 'NoSuchKey' || err.name === 'NotFound' || (err.$metadata && err.$metadata.httpStatusCode === 404));

  const api = {
    bucket,
    async getBuffer(key) {
      try {
        const r = await get().send(new (sdk().GetObjectCommand)({ Bucket: bucket, Key: key }));
        return Buffer.from(await r.Body.transformToByteArray());
      } catch (err) { if (missing(err)) return null; throw err; }
    },
    async getText(key) { const b = await api.getBuffer(key); return b === null ? null : b.toString('utf8'); },
    async getJson(key) { const t = await api.getText(key); return t === null ? null : JSON.parse(t); },
    async put(key, body, { contentType = 'application/octet-stream', cacheControl } = {}) {
      await get().send(new (sdk().PutObjectCommand)({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, CacheControl: cacheControl }));
    },
    async delete(key) { await get().send(new (sdk().DeleteObjectCommand)({ Bucket: bucket, Key: key })); },
    // Big files, streamed (the local pipeline's ffmpeg works on files).
    async download(key, filePath) {
      const r = await get().send(new (sdk().GetObjectCommand)({ Bucket: bucket, Key: key }));
      await require('stream/promises').pipeline(r.Body, require('fs').createWriteStream(filePath));
    },
    async uploadFile(key, filePath, { contentType = 'application/octet-stream' } = {}) {
      const fs = require('fs');
      await get().send(new (sdk().PutObjectCommand)({ Bucket: bucket, Key: key, Body: fs.createReadStream(filePath), ContentLength: fs.statSync(filePath).size, ContentType: contentType }));
    },
    async list(prefix) {
      const out = []; let ContinuationToken;
      do {
        const r = await get().send(new (sdk().ListObjectsV2Command)({ Bucket: bucket, Prefix: prefix, ContinuationToken }));
        for (const o of r.Contents || []) out.push({ key: o.Key, size: o.Size });
        ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (ContinuationToken);
      return out;
    },
    async head(key) {
      try { const r = await get().send(new (sdk().HeadObjectCommand)({ Bucket: bucket, Key: key })); return { size: r.ContentLength, contentType: r.ContentType }; }
      catch (err) { if (missing(err)) return null; throw err; }
    },
    presignGet(key, { expires = 3600 } = {}) { return presign(new (sdk().GetObjectCommand)({ Bucket: bucket, Key: key }), expires); },
    presignPut(key, { contentType = 'application/octet-stream', expires = 900 } = {}) { return presign(new (sdk().PutObjectCommand)({ Bucket: bucket, Key: key, ContentType: contentType }), expires); },
    multipart: {
      async start(key, contentType = 'application/octet-stream') {
        const r = await get().send(new (sdk().CreateMultipartUploadCommand)({ Bucket: bucket, Key: key, ContentType: contentType }));
        return r.UploadId;
      },
      partUrl(key, uploadId, n, { expires = 3600 } = {}) { return presign(new (sdk().UploadPartCommand)({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: n }), expires); },
      async parts(key, uploadId) {
        const out = []; let PartNumberMarker;
        do {
          const r = await get().send(new (sdk().ListPartsCommand)({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumberMarker }));
          for (const p of r.Parts || []) out.push({ n: p.PartNumber, etag: p.ETag, size: p.Size });
          PartNumberMarker = r.IsTruncated ? r.NextPartNumberMarker : undefined;
        } while (PartNumberMarker);
        return out;
      },
      async complete(key, uploadId, parts) {
        await get().send(new (sdk().CompleteMultipartUploadCommand)({ Bucket: bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts.slice().sort((a, b) => a.n - b.n).map((p) => ({ PartNumber: p.n, ETag: p.etag })) } }));
      },
      async abort(key, uploadId) { await get().send(new (sdk().AbortMultipartUploadCommand)({ Bucket: bucket, Key: key, UploadId: uploadId })); },
    },
  };
  return api;
}
module.exports = { makeS3 };
