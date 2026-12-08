// lib/aws/config.js — every AWS setting comes from the environment
// (Terraform sets them on the ECS task; docker-compose sets them locally).
//
// Endpoints: the AWS SDK reads AWS_ENDPOINT_URL and AWS_ENDPOINT_URL_<SERVICE>
// by itself (the local stack points them at DynamoDB Local, RustFS and
// ElasticMQ). S3_FORCE_PATH_STYLE=1 is needed for RustFS (and other S3 stand-ins).
function awsConfig(env = process.env) {
  return {
    region: env.AWS_REGION || env.AWS_DEFAULT_REGION || 'us-east-1',
    tables: { app: env.TABLE_APP || 'bs-app', usage: env.TABLE_USAGE || 'bs-usage' },
    buckets: { media: env.BUCKET_MEDIA || 'bs-media' },
    queues: { high: env.QUEUE_JOBS_HIGH || '', low: env.QUEUE_JOBS_LOW || '' },
    s3ForcePathStyle: env.S3_FORCE_PATH_STYLE === '1',
    // Presigned URLs the browser uses must name an address it can reach
    // (locally RustFS's published port, not the compose network's name).
    s3PublicEndpoint: env.S3_PUBLIC_ENDPOINT || '',
    cognito: { userPoolId: env.COGNITO_USER_POOL_ID || '', clientId: env.COGNITO_CLIENT_ID || '' },
    metricsNamespace: env.METRICS_NAMESPACE || 'BabyStreams',
    service: env.SERVICE_NAME || 'core',
  };
}
module.exports = { awsConfig };
