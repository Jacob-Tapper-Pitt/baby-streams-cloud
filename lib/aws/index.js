// lib/aws/index.js — every AWS client the services use, from the
// environment. Tests build the same shape from tests/fixtures/fakeaws.
const { awsConfig } = require('./config');
const { makeDynamo } = require('./dynamo');
const { makeS3 } = require('./s3');
const S = require('./services');

function makeAws(env = process.env) {
  const cfg = awsConfig(env);
  const { region } = cfg;
  return {
    cfg,
    app: makeDynamo({ table: cfg.tables.app, region }),
    usage: makeDynamo({ table: cfg.tables.usage, region }),
    media: makeS3({ bucket: cfg.buckets.media, region, forcePathStyle: cfg.s3ForcePathStyle, publicEndpoint: cfg.s3PublicEndpoint }),
    sqs: S.makeSqs({ region }),
    sfn: S.makeSfn({ region }),
    secrets: S.makeSecrets({ region }),
    cognito: S.makeCognito({ region, clientId: cfg.cognito.clientId, userPoolId: cfg.cognito.userPoolId }),
    polly: S.makePolly({ region }),
    translate: S.makeTranslate({ region }),
    transcribe: S.makeTranscribe({ region }),
    metrics: S.makeMetrics({ namespace: cfg.metricsNamespace, service: cfg.service }),
  };
}
module.exports = { makeAws, awsConfig };
