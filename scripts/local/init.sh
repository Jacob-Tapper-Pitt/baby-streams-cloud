#!/bin/sh
# The local stack's tables, bucket and queues (docker-compose's "init"
# service; the same shapes Terraform makes in AWS — infra/modules/data).
set -e
A="aws --region us-east-1"
until $A dynamodb list-tables --endpoint-url http://dynamodb:8000 >/dev/null 2>&1; do sleep 1; done
$A dynamodb create-table --endpoint-url http://dynamodb:8000 --table-name bs-app \
  --attribute-definitions AttributeName=PK,AttributeType=S AttributeName=SK,AttributeType=S AttributeName=ts,AttributeType=N \
  --key-schema AttributeName=PK,KeyType=HASH AttributeName=SK,KeyType=RANGE \
  --local-secondary-indexes 'IndexName=byTime,KeySchema=[{AttributeName=PK,KeyType=HASH},{AttributeName=ts,KeyType=RANGE}],Projection={ProjectionType=ALL}' \
  --billing-mode PAY_PER_REQUEST 2>/dev/null || echo "bs-app exists"
$A dynamodb create-table --endpoint-url http://dynamodb:8000 --table-name bs-usage \
  --attribute-definitions AttributeName=PK,AttributeType=S AttributeName=SK,AttributeType=S AttributeName=GSI1PK,AttributeType=S AttributeName=used,AttributeType=N \
  --key-schema AttributeName=PK,KeyType=HASH AttributeName=SK,KeyType=RANGE \
  --global-secondary-indexes 'IndexName=byMonth,KeySchema=[{AttributeName=GSI1PK,KeyType=HASH},{AttributeName=used,KeyType=RANGE}],Projection={ProjectionType=ALL}' \
  --billing-mode PAY_PER_REQUEST 2>/dev/null || echo "bs-usage exists"
until $A s3api list-buckets --endpoint-url http://rustfs:9000 >/dev/null 2>&1; do sleep 1; done
$A s3api create-bucket --endpoint-url http://rustfs:9000 --bucket bs-media 2>/dev/null || echo "bs-media exists"
# The browser uploads parts straight to the bucket and needs each part's ETag.
$A s3api put-bucket-cors --endpoint-url http://rustfs:9000 --bucket bs-media --cors-configuration \
  '{"CORSRules":[{"AllowedOrigins":["http://localhost:3000"],"AllowedMethods":["PUT","GET"],"AllowedHeaders":["*"],"ExposeHeaders":["ETag"],"MaxAgeSeconds":3600}]}' || true
until $A sqs list-queues --endpoint-url http://elasticmq:9324 >/dev/null 2>&1; do sleep 1; done
for q in bs-jobs-high bs-jobs-low; do $A sqs create-queue --endpoint-url http://elasticmq:9324 --queue-name $q >/dev/null; done
echo "local stack ready"
