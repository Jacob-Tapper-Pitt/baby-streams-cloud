# The upload pipeline (RFC 0001, as built): S3's "Object Created" for an
# upload's original → EventBridge → Step Functions: Parse (Lambda) →
# Convert (the worker, through SQS with a task token) → Register (Lambda:
# bs-app, then the core /internal route) → done; anything failing → Failed.
variable "name" { type = string }
variable "vpc_id" { type = string }
variable "vpc_cidr" { type = string }
variable "subnet_ids" { type = list(string) }
variable "media_bucket_name" { type = string }
variable "app_table_name" { type = string }
variable "app_table_arn" { type = string }
variable "convert_queue_url" { type = string }
variable "convert_queue_arn" { type = string }
variable "core_internal_url" { type = string }
variable "internal_secret" {
  type      = string
  sensitive = true
}
variable "pipeline_dir" { type = string }
variable "state_machine_file" { type = string }

data "archive_file" "pipeline" {
  type        = "zip"
  source_dir  = var.pipeline_dir
  output_path = "${path.module}/.build/pipeline.zip"
}

resource "aws_iam_role" "fn" {
  name_prefix = "${var.name}-pipeline-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "lambda.amazonaws.com" } }] })
}
resource "aws_iam_role_policy_attachment" "fn_vpc" {
  role       = aws_iam_role.fn.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}
resource "aws_iam_role_policy" "fn" {
  role   = aws_iam_role.fn.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["dynamodb:UpdateItem"], Resource = var.app_table_arn }] })
}

resource "aws_security_group" "fn" {
  name_prefix = "${var.name}-pipeline-"
  vpc_id      = var.vpc_id
  egress {
    description = "the core /internal route on the ALB; DynamoDB through its gateway endpoint"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_lambda_function" "step" {
  for_each         = toset(["parse", "register", "fail"])
  function_name    = "${var.name}-pipeline-${each.key}"
  role             = aws_iam_role.fn.arn
  runtime          = "nodejs22.x"
  handler          = "index.${each.key}"
  filename         = data.archive_file.pipeline.output_path
  source_code_hash = data.archive_file.pipeline.output_base64sha256
  timeout          = 30
  memory_size      = 256
  vpc_config {
    subnet_ids         = var.subnet_ids
    security_group_ids = [aws_security_group.fn.id]
  }
  environment {
    variables = { TABLE_APP = var.app_table_name, CORE_INTERNAL_URL = var.core_internal_url, INTERNAL_SECRET = var.internal_secret }
  }
}

resource "aws_iam_role" "sfn" {
  name_prefix = "${var.name}-sfn-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "states.amazonaws.com" } }] })
}
resource "aws_iam_role_policy" "sfn" {
  role = aws_iam_role.sfn.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["lambda:InvokeFunction"], Resource = [for f in aws_lambda_function.step : f.arn] },
    { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = var.convert_queue_arn },
  ] })
}

resource "aws_sfn_state_machine" "this" {
  name     = "${var.name}-uploads"
  role_arn = aws_iam_role.sfn.arn
  definition = templatefile(var.state_machine_file, {
    parse_arn         = aws_lambda_function.step["parse"].arn
    register_arn      = aws_lambda_function.step["register"].arn
    fail_arn          = aws_lambda_function.step["fail"].arn
    convert_queue_url = var.convert_queue_url
  })
}

resource "aws_iam_role" "events" {
  name_prefix = "${var.name}-events-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "events.amazonaws.com" } }] })
}
resource "aws_iam_role_policy" "events" {
  role   = aws_iam_role.events.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["states:StartExecution"], Resource = aws_sfn_state_machine.this.arn }] })
}

# Only an upload's original starts it (not the converted files, not extracted subtitles).
resource "aws_cloudwatch_event_rule" "upload" {
  name = "${var.name}-upload-finished"
  event_pattern = jsonencode({
    source        = ["aws.s3"]
    "detail-type" = ["Object Created"]
    detail = {
      bucket = { name = [var.media_bucket_name] }
      object = { key = [{ wildcard = "uploads/*/*/source.*" }] }
    }
  })
}
resource "aws_cloudwatch_event_target" "sfn" {
  rule     = aws_cloudwatch_event_rule.upload.name
  arn      = aws_sfn_state_machine.this.arn
  role_arn = aws_iam_role.events.arn
}

output "state_machine_arn" { value = aws_sfn_state_machine.this.arn }
