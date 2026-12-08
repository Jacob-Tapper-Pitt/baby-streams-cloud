# The data (RFC 0001, "Data Model"): bs-app and bs-usage in DynamoDB, the
# website and media buckets in S3, the job queues in SQS.
variable "name" { type = string }
variable "site_origin" {
  type        = string
  description = "https://<the CloudFront domain>: the browser uploads to the media bucket from there"
}

# ---- DynamoDB ------------------------------------------------------------------
resource "aws_dynamodb_table" "app" {
  name         = "${var.name}-app"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"
  attribute {
    name = "PK"
    type = "S"
  }
  attribute {
    name = "SK"
    type = "S"
  }
  attribute {
    name = "ts"
    type = "N"
  }
  local_secondary_index {
    name            = "byTime"
    range_key       = "ts"
    projection_type = "ALL"
  }
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }
  point_in_time_recovery { enabled = true }
}

resource "aws_dynamodb_table" "usage" {
  name         = "${var.name}-usage"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"
  attribute {
    name = "PK"
    type = "S"
  }
  attribute {
    name = "SK"
    type = "S"
  }
  attribute {
    name = "GSI1PK"
    type = "S"
  }
  attribute {
    name = "used"
    type = "N"
  }
  global_secondary_index {
    name            = "byMonth"
    hash_key        = "GSI1PK"
    range_key       = "used"
    projection_type = "ALL"
  }
}

# ---- S3 ------------------------------------------------------------------------
resource "aws_s3_bucket" "web" {
  bucket_prefix = "${var.name}-web-"
  force_destroy = true
}
resource "aws_s3_bucket" "media" {
  bucket_prefix = "${var.name}-media-"
  force_destroy = true # the teardown workflow can delete everything
}
resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = aws_s3_bucket.web.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_public_access_block" "media" {
  bucket                  = aws_s3_bucket.media.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_versioning" "web" {
  bucket = aws_s3_bucket.web.id
  versioning_configuration { status = "Enabled" }
}
# The owner's browser puts upload parts straight here.
resource "aws_s3_bucket_cors_configuration" "media" {
  bucket = aws_s3_bucket.media.id
  cors_rule {
    allowed_origins = [var.site_origin]
    allowed_methods = ["PUT", "GET"]
    allowed_headers = ["*"]
    expose_headers  = ["ETag"]
    max_age_seconds = 3600
  }
}
# An upload's "Object Created" goes to EventBridge (the pipeline's trigger).
resource "aws_s3_bucket_notification" "media" {
  bucket      = aws_s3_bucket.media.id
  eventbridge = true
}
# Unfinished multipart uploads cost storage: abandoned ones go after a week.
resource "aws_s3_bucket_lifecycle_configuration" "media" {
  bucket = aws_s3_bucket.media.id
  rule {
    id     = "abandoned-uploads"
    status = "Enabled"
    filter { prefix = "uploads/" }
    abort_incomplete_multipart_upload { days_after_initiation = 7 }
  }
}

# ---- SQS -----------------------------------------------------------------------
resource "aws_sqs_queue" "dlq" {
  name                      = "${var.name}-jobs-dlq"
  message_retention_seconds = 1209600
}
resource "aws_sqs_queue" "high" {
  name                       = "${var.name}-jobs-high"
  visibility_timeout_seconds = 300
  receive_wait_time_seconds  = 20
  redrive_policy             = jsonencode({ deadLetterTargetArn = aws_sqs_queue.dlq.arn, maxReceiveCount = 3 })
}
resource "aws_sqs_queue" "low" {
  name                       = "${var.name}-jobs-low"
  visibility_timeout_seconds = 300
  receive_wait_time_seconds  = 20
  redrive_policy             = jsonencode({ deadLetterTargetArn = aws_sqs_queue.dlq.arn, maxReceiveCount = 3 })
}

output "app_table" { value = aws_dynamodb_table.app }
output "usage_table" { value = aws_dynamodb_table.usage }
output "web_bucket" { value = aws_s3_bucket.web }
output "media_bucket" { value = aws_s3_bucket.media }
output "queue_high" { value = aws_sqs_queue.high }
output "queue_low" { value = aws_sqs_queue.low }
output "queue_dlq" { value = aws_sqs_queue.dlq }
