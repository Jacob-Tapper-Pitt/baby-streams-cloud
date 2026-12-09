# Baby Streams Cloud on AWS (RFC 0001): everything, from one root module.
# From a fresh clone: infra/bootstrap once, then the deploy workflow (or
# terraform apply here, then build and push the images; see the README).

data "aws_caller_identity" "me" {}

locals {
  repo_root = abspath("${path.root}/../../..")
  # Whether there is an OpenSubtitles key at all isn't secret (the key is):
  # Terraform won't decide which resources exist from a sensitive value.
  opensubtitles_on = nonsensitive(var.opensubtitles_api_key != "")
  turn_on          = nonsensitive(var.cloudflare_turn_key_id != "" && var.cloudflare_turn_api_token != "")
}

# ---- secrets, made here (kept in the encrypted, private state bucket) -------------------
resource "random_password" "internal" {
  length  = 48
  special = false
}
resource "random_password" "origin_verify" {
  length  = 48
  special = false # it's matched literally by the ALB's header rule
}
resource "random_password" "media_signing" {
  length  = 48
  special = false
}
resource "tls_private_key" "cdn" {
  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "aws_secretsmanager_secret" "s" {
  for_each                = toset(concat(["internal", "origin-verify", "media-signing", "cdn-private-key"], concat(local.opensubtitles_on ? ["opensubtitles"] : [], local.turn_on ? ["turn-key-id", "turn-api-token"] : [])))
  name_prefix             = "${var.name}/${each.key}-"
  recovery_window_in_days = 0 # the teardown workflow deletes them at once
}
resource "aws_secretsmanager_secret_version" "s" {
  for_each  = aws_secretsmanager_secret.s
  secret_id = each.value.id
  secret_string = {
    "internal"        = random_password.internal.result
    "origin-verify"   = random_password.origin_verify.result
    "media-signing"   = random_password.media_signing.result
    "cdn-private-key" = tls_private_key.cdn.private_key_pem
    "opensubtitles"   = var.opensubtitles_api_key
    "turn-key-id"     = var.cloudflare_turn_key_id
    "turn-api-token"  = var.cloudflare_turn_api_token
  }[each.key]
}

# ---- the parts ---------------------------------------------------------------------------
module "network" {
  source        = "../../modules/network"
  name          = var.name
  private_tasks = var.private_tasks
}

module "data" {
  source      = "../../modules/data"
  name        = var.name
  site_origin = "https://${module.edge.domain_name}"
}

module "ecr" {
  source = "../../modules/ecr"
  name   = var.name
}

module "auth" {
  source = "../../modules/auth"
  name   = var.name
}

module "alb" {
  source        = "../../modules/alb"
  name          = var.name
  vpc_id        = module.network.vpc_id
  vpc_cidr      = module.network.vpc_cidr
  subnet_ids    = module.network.private_subnet_ids
  origin_secret = random_password.origin_verify.result
}

module "api" {
  source              = "../../modules/api"
  name                = var.name
  region              = var.region
  vpc_id              = module.network.vpc_id
  vpc_cidr            = module.network.vpc_cidr
  subnet_ids          = module.network.private_subnet_ids
  alb_arn             = module.alb.arn
  alb_dns_name        = module.alb.dns_name
  origin_secret       = random_password.origin_verify.result
  user_pool_arn       = module.auth.user_pool_arn
  user_pool_id        = module.auth.user_pool_id
  user_pool_client_id = module.auth.client_id
  app_table_name      = module.data.app_table.name
  app_table_arn       = module.data.app_table.arn
  authorizer_dir      = "${local.repo_root}/lambda/authorizer"
}

module "edge" {
  source               = "../../modules/edge"
  name                 = var.name
  region               = var.region
  web_bucket           = module.data.web_bucket
  media_bucket         = module.data.media_bucket
  api_domain           = module.api.invoke_domain
  api_stage            = module.api.stage_name
  alb_arn              = module.alb.arn
  alb_dns_name         = module.alb.dns_name
  origin_secret        = random_password.origin_verify.result
  media_public_key_pem = tls_private_key.cdn.public_key_pem
}

module "ecs" {
  source                = "../../modules/ecs"
  name                  = var.name
  region                = var.region
  vpc_id                = module.network.vpc_id
  vpc_cidr              = module.network.vpc_cidr
  subnet_ids            = module.network.task_subnet_ids
  assign_public_ip      = module.network.tasks_public_ip
  core_target_group_arn = module.alb.core_target_group_arn
  llm_target_group_arn  = module.alb.llm_target_group_arn
  image_core            = "${module.ecr.core_url}:${var.image_tag}"
  image_llm_proxy       = "${module.ecr.llm_proxy_url}:${var.image_tag}"
  vllm_image            = var.vllm_image
  llm_model             = var.llm_model
  llm_cpu               = var.llm_cpu
  llm_memory            = var.llm_memory
  llm_max               = var.llm_max
  llm_shm_tmpfs         = var.llm_shm_tmpfs
  worker_max            = var.worker_max
  monthly_token_quota   = var.monthly_token_quota
  app_table_arn         = module.data.app_table.arn
  usage_table_arn       = module.data.usage_table.arn
  media_bucket_arn      = module.data.media_bucket.arn
  queue_arns            = [module.data.queue_high.arn, module.data.queue_low.arn]
  queue_names           = [module.data.queue_high.name, module.data.queue_low.name]
  env = {
    NODE_ENV             = "production"
    AWS_REGION           = var.region
    PUBLIC_ORIGIN        = "https://${module.edge.domain_name}"
    TABLE_APP            = module.data.app_table.name
    TABLE_USAGE          = module.data.usage_table.name
    BUCKET_MEDIA         = module.data.media_bucket.bucket
    QUEUE_JOBS_HIGH      = module.data.queue_high.url
    QUEUE_JOBS_LOW       = module.data.queue_low.url
    COGNITO_USER_POOL_ID = module.auth.user_pool_id
    COGNITO_CLIENT_ID    = module.auth.client_id
    CF_KEY_PAIR_ID       = module.edge.key_pair_id
    CSP_CONNECT_EXTRA    = "https://${module.data.media_bucket.bucket_regional_domain_name} https://${module.data.media_bucket.bucket}.s3.amazonaws.com"
    TRANSLATE_ENABLED    = var.translate_enabled ? "1" : "0"
    TRANSCRIBE_ENABLED   = var.transcribe_enabled ? "1" : "0"
  }
  secrets = merge({
    INTERNAL_SECRET      = aws_secretsmanager_secret.s["internal"].arn
    ORIGIN_VERIFY_SECRET = aws_secretsmanager_secret.s["origin-verify"].arn
    MEDIA_SIGNING_KEY    = aws_secretsmanager_secret.s["media-signing"].arn
    CF_PRIVATE_KEY       = aws_secretsmanager_secret.s["cdn-private-key"].arn
  }, local.opensubtitles_on ? { OPENSUBTITLES_API_KEY = aws_secretsmanager_secret.s["opensubtitles"].arn } : {},
    local.turn_on ? { CLOUDFLARE_TURN_KEY_ID = aws_secretsmanager_secret.s["turn-key-id"].arn, CLOUDFLARE_TURN_API_TOKEN = aws_secretsmanager_secret.s["turn-api-token"].arn } : {})
}

module "pipeline" {
  source             = "../../modules/pipeline"
  name               = var.name
  media_bucket_name  = module.data.media_bucket.bucket
  app_table_name     = module.data.app_table.name
  app_table_arn      = module.data.app_table.arn
  convert_queue_url  = module.data.queue_high.url
  convert_queue_arn  = module.data.queue_high.arn
  pipeline_dir       = "${local.repo_root}/lambda/pipeline"
  state_machine_file = "${local.repo_root}/pipeline/state-machine.asl.json"
}

module "observability" {
  source             = "../../modules/observability"
  name               = var.name
  region             = var.region
  alert_email        = var.alert_email
  monthly_budget_usd = var.monthly_budget_usd
  dlq_name           = module.data.queue_dlq.name
  state_machine_arn  = module.pipeline.state_machine_arn
  api_name           = module.api.api_name
  alb_arn_suffix     = module.alb.arn_suffix
  core_tg_arn_suffix = module.alb.core_target_group_suffix
  cluster_name       = module.ecs.cluster_name
  queue_names        = [module.data.queue_high.name, module.data.queue_low.name]
}
