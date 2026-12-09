# API Gateway (RFC 0001): a REST API in front of the internal ALB through a
# VPC link v2 (no NLB in between). Defined as one OpenAPI document:
#   public:     /api/health, /api/auth/* (sign-in goes through core to Cognito)
#   no check:   GET links the browser opens as media (subtitles, voice, photos,
#               Learn's voice, the device check): they carry signed tokens core checks
#   Cognito:    an owner's pages (home, uploads, usage)
#   Lambda:     everything else: an owner's token or a room's (the invite link)
# The caller's tenant goes to the backend as X-BS-Tenant; every request gets
# X-BS-Origin-Verify, without which the ALB refuses it.
variable "name" { type = string }
variable "region" { type = string }
variable "vpc_id" { type = string }
variable "vpc_cidr" { type = string }
variable "subnet_ids" { type = list(string) }
variable "alb_arn" {
  type        = string
  description = "integrationTarget: the ALB itself (API Gateway refuses a listener ARN here); the port in the uri picks its listener"
}
variable "alb_dns_name" { type = string }
variable "origin_secret" {
  type      = string
  sensitive = true
}
variable "user_pool_arn" { type = string }
variable "user_pool_id" { type = string }
variable "user_pool_client_id" { type = string }
variable "app_table_name" { type = string }
variable "app_table_arn" { type = string }
variable "authorizer_dir" {
  type        = string
  description = "lambda/authorizer, with its node_modules installed (npm ci in CI)"
}

# ---- the authorizer Lambda (lambda/authorizer) ---------------------------------------
data "archive_file" "authorizer" {
  type        = "zip"
  source_dir  = var.authorizer_dir
  output_path = "${path.module}/.build/authorizer.zip"
}
resource "aws_iam_role" "authorizer" {
  name_prefix = "${var.name}-authz-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "lambda.amazonaws.com" } }] })
}
resource "aws_iam_role_policy_attachment" "authorizer_logs" {
  role       = aws_iam_role.authorizer.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}
resource "aws_iam_role_policy" "authorizer" {
  role   = aws_iam_role.authorizer.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["dynamodb:GetItem"], Resource = var.app_table_arn }] })
}
resource "aws_lambda_function" "authorizer" {
  function_name    = "${var.name}-authorizer"
  role             = aws_iam_role.authorizer.arn
  runtime          = "nodejs22.x"
  handler          = "index.handler"
  filename         = data.archive_file.authorizer.output_path
  source_code_hash = data.archive_file.authorizer.output_base64sha256
  timeout          = 5
  memory_size      = 256
  environment {
    variables = { TABLE_APP = var.app_table_name, COGNITO_USER_POOL_ID = var.user_pool_id, COGNITO_CLIENT_ID = var.user_pool_client_id }
  }
}
resource "aws_lambda_permission" "authorizer" {
  statement_id  = "apigateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.authorizer.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.this.execution_arn}/authorizers/*"
}

# ---- the VPC link v2 to the internal ALB ---------------------------------------------
resource "aws_security_group" "link" {
  name_prefix = "${var.name}-vpclink-"
  vpc_id      = var.vpc_id
  egress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }
  lifecycle { create_before_destroy = true }
}
resource "aws_apigatewayv2_vpc_link" "this" {
  name               = "${var.name}-alb"
  subnet_ids         = var.subnet_ids
  security_group_ids = [aws_security_group.link.id]
}

# ---- the API, as OpenAPI ---------------------------------------------------------------
locals {
  any = "x-amazon-apigateway-any-method"
  routes = [
    { path = "/api/health", method = "get", auth = "none" },
    { path = "/api/auth/{proxy+}", method = local.any, auth = "none" },
    { path = "/api/subtitles/{proxy+}", method = "get", auth = "none" },
    { path = "/api/voice/{proxy+}", method = "get", auth = "none" },
    { path = "/api/photos/{proxy+}", method = "get", auth = "none" },
    { path = "/api/learn/say", method = "get", auth = "none" },
    { path = "/api/check/{proxy+}", method = local.any, auth = "none" },
    { path = "/api/home", method = "get", auth = "owner" },
    { path = "/api/uploads", method = local.any, auth = "owner" },
    { path = "/api/uploads/{proxy+}", method = local.any, auth = "owner" },
    { path = "/api/v1/usage", method = "get", auth = "owner" },
    { path = "/api/v1/llm/explain", method = "post", auth = "member" },
    { path = "/api/{proxy+}", method = local.any, auth = "member" },
  ]
  tenant_header = {
    none   = {}
    owner  = { "integration.request.header.X-BS-Tenant" = "context.authorizer.claims.sub", "integration.request.header.X-BS-Email" = "context.authorizer.claims.email" }
    member = { "integration.request.header.X-BS-Tenant" = "context.authorizer.tenantId" }
  }
  security = { none = [], owner = [{ owner = [] }], member = [{ member = [] }] }
  openapi = {
    openapi = "3.0.1"
    info    = { title = "${var.name}-api", version = "1" }
    "x-amazon-apigateway-binary-media-types" = ["*/*"]
    paths = { for r in local.routes : r.path => { (r.method) = {
      parameters = length(regexall("\\{proxy\\+\\}", r.path)) > 0 ? [{ name = "proxy", in = "path", required = true, schema = { type = "string" } }] : []
      security   = local.security[r.auth]
      "x-amazon-apigateway-integration" = {
        type                = "http_proxy"
        httpMethod          = "ANY"
        uri                 = "http://${var.alb_dns_name}:80${replace(r.path, "{proxy+}", "{proxy}")}"
        connectionType      = "VPC_LINK"
        connectionId        = aws_apigatewayv2_vpc_link.this.id
        integrationTarget   = var.alb_arn
        passthroughBehavior = "when_no_match"
        timeoutInMillis     = 29000
        requestParameters = merge(
          length(regexall("\\{proxy\\+\\}", r.path)) > 0 ? { "integration.request.path.proxy" = "method.request.path.proxy" } : {},
          { "integration.request.header.X-BS-Origin-Verify" = "'${var.origin_secret}'" },
          local.tenant_header[r.auth],
        )
      }
    } } }
    components = { securitySchemes = {
      owner = {
        type = "apiKey", name = "Authorization", in = "header"
        "x-amazon-apigateway-authtype"   = "cognito_user_pools"
        "x-amazon-apigateway-authorizer" = { type = "cognito_user_pools", providerARNs = [var.user_pool_arn] }
      }
      member = {
        type = "apiKey", name = "X-Room-Id", in = "header"
        "x-amazon-apigateway-authtype" = "custom"
        "x-amazon-apigateway-authorizer" = {
          type                         = "request"
          authorizerUri                = "arn:aws:apigateway:${var.region}:lambda:path/2015-03-31/functions/${aws_lambda_function.authorizer.arn}/invocations"
          authorizerResultTtlInSeconds = 0
        }
      }
    } }
  }
}

resource "aws_api_gateway_rest_api" "this" {
  name = "${var.name}-api"
  body = jsonencode(local.openapi)
  endpoint_configuration { types = ["REGIONAL"] }
}

resource "aws_api_gateway_deployment" "this" {
  rest_api_id = aws_api_gateway_rest_api.this.id
  triggers    = { body = sha1(jsonencode(local.openapi)) }
  lifecycle { create_before_destroy = true }
}

resource "aws_api_gateway_stage" "prod" {
  rest_api_id   = aws_api_gateway_rest_api.this.id
  deployment_id = aws_api_gateway_deployment.this.id
  stage_name    = "prod"
}

# Throttling for the whole API (each caller is also rate-limited by core).
resource "aws_api_gateway_method_settings" "all" {
  rest_api_id = aws_api_gateway_rest_api.this.id
  stage_name  = aws_api_gateway_stage.prod.stage_name
  method_path = "*/*"
  settings {
    throttling_burst_limit = 200
    throttling_rate_limit  = 100
  }
}

output "rest_api_id" { value = aws_api_gateway_rest_api.this.id }
output "invoke_domain" { value = "${aws_api_gateway_rest_api.this.id}.execute-api.${var.region}.amazonaws.com" }
output "stage_name" { value = aws_api_gateway_stage.prod.stage_name }
output "api_name" { value = aws_api_gateway_rest_api.this.name }
