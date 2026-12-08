# ECS on Fargate (RFC 0001): three services in one cluster, found by each
# other through Service Connect:
#   core    the Node app (rooms, sync, chat, Play, Learn, the API); one task
#   llm     FastAPI (llm-proxy) in front of vLLM on the CPU, same task; 0..N
#   worker  background jobs and the uploads' conversion (ffmpeg); 0..N on the queues
variable "name" { type = string }
variable "region" { type = string }
variable "vpc_id" { type = string }
variable "vpc_cidr" { type = string }
variable "subnet_ids" { type = list(string) }
variable "assign_public_ip" { type = bool }
variable "core_target_group_arn" { type = string }
variable "llm_target_group_arn" { type = string }
variable "image_core" { type = string }
variable "image_llm_proxy" { type = string }
variable "vllm_image" { type = string }
variable "llm_model" { type = string }
variable "llm_cpu" { type = number }
variable "llm_memory" { type = number }
variable "llm_max" { type = number }
variable "llm_shm_tmpfs" {
  type        = bool
  default     = false
  description = "A 2 GiB tmpfs at /dev/shm for vLLM (Fargate's tmpfs mounts; on only if vLLM needs it)"
}
variable "worker_max" { type = number }
variable "env" {
  type        = map(string)
  description = "Settings every Node task gets (tables, bucket, queues, Cognito, origin…)"
}
variable "secrets" {
  type        = map(string)
  description = "Environment variable name → Secrets Manager secret ARN"
}
variable "app_table_arn" { type = string }
variable "usage_table_arn" { type = string }
variable "media_bucket_arn" { type = string }
variable "queue_arns" { type = list(string) }
variable "queue_names" { type = list(string) }
variable "monthly_token_quota" { type = number }

data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_ecs_cluster" "this" {
  name = var.name
  service_connect_defaults { namespace = aws_service_discovery_http_namespace.this.arn }
}

resource "aws_service_discovery_http_namespace" "this" { name = var.name }

resource "aws_cloudwatch_log_group" "svc" {
  for_each          = toset(["core", "worker", "llm"])
  name              = "/${var.name}/${each.key}"
  retention_in_days = 14
}

# ---- roles: pulling and starting (execution); what each service may do (task) ------
resource "aws_iam_role" "execution" {
  name_prefix        = "${var.name}-exec-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}
resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "execution_secrets" {
  role = aws_iam_role.execution.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = values(var.secrets)
  }] })
}

resource "aws_iam_role" "core" {
  name_prefix        = "${var.name}-core-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}
resource "aws_iam_role_policy" "core" {
  role = aws_iam_role.core.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:BatchWriteItem"], Resource = [var.app_table_arn, "${var.app_table_arn}/index/*"] },
    { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"], Resource = "${var.media_bucket_arn}/*" },
    { Effect = "Allow", Action = ["s3:ListBucket"], Resource = var.media_bucket_arn },
    { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = var.queue_arns },
    # These two can't be scoped to a resource ARN.
    { Effect = "Allow", Action = ["polly:SynthesizeSpeech", "translate:TranslateText"], Resource = "*", Condition = { StringEquals = { "aws:RequestedRegion" = var.region } } },
  ] })
}

resource "aws_iam_role" "worker" {
  name_prefix        = "${var.name}-worker-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}
resource "aws_iam_role_policy" "worker" {
  role = aws_iam_role.worker.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"], Resource = var.queue_arns },
    { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${var.media_bucket_arn}/*" },
    { Effect = "Allow", Action = ["s3:ListBucket"], Resource = var.media_bucket_arn },
    { Effect = "Allow", Action = ["states:SendTaskSuccess", "states:SendTaskFailure", "states:SendTaskHeartbeat"], Resource = "*" },
    { Effect = "Allow", Action = ["transcribe:StartTranscriptionJob", "transcribe:GetTranscriptionJob", "translate:TranslateText"], Resource = "*", Condition = { StringEquals = { "aws:RequestedRegion" = var.region } } },
  ] })
}

resource "aws_iam_role" "llm" {
  name_prefix        = "${var.name}-llm-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}
resource "aws_iam_role_policy" "llm" {
  role = aws_iam_role.llm.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"], Resource = [var.usage_table_arn, "${var.usage_table_arn}/index/*"] },
  ] })
}

# ---- the tasks' network: only the VPC may reach them ------------------------------
resource "aws_security_group" "tasks" {
  name_prefix = "${var.name}-tasks-"
  vpc_id      = var.vpc_id
  ingress {
    description = "the ALB, and the services through Service Connect"
    from_port   = 0
    to_port     = 65535
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }
  egress {
    description = "out: AWS APIs, the model's weights, OpenSubtitles, TURN"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  lifecycle { create_before_destroy = true }
}

locals {
  env_list     = [for k, v in var.env : { name = k, value = v }]
  secrets_list = [for k, v in var.secrets : { name = k, valueFrom = v }]
  log = { for svc in ["core", "worker", "llm"] : svc => {
    logDriver = "awslogs"
    options   = { "awslogs-group" = "/${var.name}/${svc}", "awslogs-region" = var.region, "awslogs-stream-prefix" = svc }
  } }
}

# ---- core ---------------------------------------------------------------------------
resource "aws_ecs_task_definition" "core" {
  family                   = "${var.name}-core"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.core.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  container_definitions = jsonencode([{
    name             = "core"
    image            = var.image_core
    essential        = true
    portMappings     = [{ name = "http", containerPort = 3000, protocol = "tcp", appProtocol = "http" }]
    environment      = concat(local.env_list, [{ name = "SERVICE_NAME", value = "core" }, { name = "LLM_URL", value = "http://llm:8080" }])
    secrets          = local.secrets_list
    logConfiguration = local.log["core"]
    stopTimeout      = 30
  }])
}

resource "aws_ecs_service" "core" {
  name                              = "core"
  cluster                           = aws_ecs_cluster.this.id
  task_definition                   = aws_ecs_task_definition.core.arn
  desired_count                     = 1 # rooms live in this one task's memory (RFC 0001)
  launch_type                       = "FARGATE"
  health_check_grace_period_seconds = 120
  deployment_minimum_healthy_percent = 0
  deployment_maximum_percent         = 100
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = [aws_security_group.tasks.id]
    assign_public_ip = var.assign_public_ip
  }
  load_balancer {
    target_group_arn = var.core_target_group_arn
    container_name   = "core"
    container_port   = 3000
  }
  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.this.arn
    service {
      port_name      = "http"
      discovery_name = "core"
      client_alias {
        port     = 3000
        dns_name = "core"
      }
    }
  }
}

# ---- worker -------------------------------------------------------------------------
resource "aws_ecs_task_definition" "worker" {
  family                   = "${var.name}-worker"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 2048
  memory                   = 4096
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.worker.arn
  ephemeral_storage { size_in_gib = 60 } # a film and its converted copy
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  container_definitions = jsonencode([{
    name             = "worker"
    image            = var.image_core
    essential        = true
    command          = ["node", "worker.js"]
    environment      = concat(local.env_list, [{ name = "SERVICE_NAME", value = "worker" }, { name = "LLM_URL", value = "http://llm:8080" }, { name = "CORE_URL", value = "http://core:3000" }])
    secrets          = local.secrets_list
    logConfiguration = local.log["worker"]
    stopTimeout      = 30
  }])
}

resource "aws_ecs_service" "worker" {
  name            = "worker"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.worker.arn
  desired_count   = 0
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = [aws_security_group.tasks.id]
    assign_public_ip = var.assign_public_ip
  }
  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.this.arn
  }
  lifecycle { ignore_changes = [desired_count] } # the autoscaler's
}

# ---- llm: the llm-proxy (FastAPI) and vLLM, one task --------------------------------
resource "aws_ecs_task_definition" "llm" {
  family                   = "${var.name}-llm"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.llm_cpu
  memory                   = var.llm_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.llm.arn
  ephemeral_storage { size_in_gib = 60 } # the model's weights
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  container_definitions = jsonencode([
    {
      name         = "llm-proxy"
      image        = var.image_llm_proxy
      essential    = true
      portMappings = [{ name = "proxy", containerPort = 8080, protocol = "tcp", appProtocol = "http" }]
      environment = [
        { name = "VLLM_URL", value = "http://127.0.0.1:8000" },
        { name = "LLM_MODEL", value = var.llm_model },
        { name = "TABLE_USAGE", value = var.env["TABLE_USAGE"] },
        { name = "AWS_REGION", value = var.region },
        { name = "MONTHLY_TOKEN_QUOTA", value = tostring(var.monthly_token_quota) },
      ]
      secrets          = [for s in local.secrets_list : s if contains(["INTERNAL_SECRET", "ORIGIN_VERIFY_SECRET"], s.name)]
      logConfiguration = local.log["llm"]
    },
    {
      name             = "vllm"
      image            = var.vllm_image
      essential        = true
      command          = ["--model", var.llm_model, "--dtype", "bfloat16", "--max-model-len", "4096", "--port", "8000"]
      environment      = [{ name = "VLLM_CPU_KVCACHE_SPACE", value = "4" }]
      linuxParameters  = var.llm_shm_tmpfs ? { tmpfs = [{ containerPath = "/dev/shm", size = 2048 }] } : null
      logConfiguration = local.log["llm"]
    },
  ])
}

resource "aws_ecs_service" "llm" {
  name                              = "llm"
  cluster                           = aws_ecs_cluster.this.id
  task_definition                   = aws_ecs_task_definition.llm.arn
  desired_count                     = 0 # off until scaled up (it's the expensive one)
  launch_type                       = "FARGATE"
  health_check_grace_period_seconds = 900 # the model downloads and loads first
  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = [aws_security_group.tasks.id]
    assign_public_ip = var.assign_public_ip
  }
  load_balancer {
    target_group_arn = var.llm_target_group_arn
    container_name   = "llm-proxy"
    container_port   = 8080
  }
  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.this.arn
    service {
      port_name      = "proxy"
      discovery_name = "llm"
      client_alias {
        port     = 8080
        dns_name = "llm"
      }
    }
  }
  lifecycle { ignore_changes = [desired_count] }
}

# ---- autoscaling -------------------------------------------------------------------
# llm: on CPU (CPU inference saturates it), between limits the scale workflow sets.
resource "aws_appautoscaling_target" "llm" {
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.llm.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = 0
  max_capacity       = var.llm_max
  lifecycle { ignore_changes = [min_capacity, max_capacity] }
}
resource "aws_appautoscaling_policy" "llm_cpu" {
  name               = "${var.name}-llm-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "ecs"
  resource_id        = aws_appautoscaling_target.llm.resource_id
  scalable_dimension = aws_appautoscaling_target.llm.scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value       = 70
    scale_in_cooldown  = 600
    scale_out_cooldown = 120
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
  }
}

# worker: one task when jobs wait; none after 15 quiet minutes.
resource "aws_appautoscaling_target" "worker" {
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.worker.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = 0
  max_capacity       = var.worker_max
  lifecycle { ignore_changes = [min_capacity, max_capacity] }
}
resource "aws_appautoscaling_policy" "worker_up" {
  name               = "${var.name}-worker-up"
  policy_type        = "StepScaling"
  service_namespace  = "ecs"
  resource_id        = aws_appautoscaling_target.worker.resource_id
  scalable_dimension = aws_appautoscaling_target.worker.scalable_dimension
  step_scaling_policy_configuration {
    adjustment_type = "ChangeInCapacity"
    cooldown        = 120
    step_adjustment {
      metric_interval_lower_bound = 0
      scaling_adjustment          = 1
    }
  }
}
resource "aws_appautoscaling_policy" "worker_down" {
  name               = "${var.name}-worker-down"
  policy_type        = "StepScaling"
  service_namespace  = "ecs"
  resource_id        = aws_appautoscaling_target.worker.resource_id
  scalable_dimension = aws_appautoscaling_target.worker.scalable_dimension
  step_scaling_policy_configuration {
    adjustment_type = "ExactCapacity"
    cooldown        = 300
    step_adjustment {
      metric_interval_upper_bound = 0
      scaling_adjustment          = 0
    }
  }
}
resource "aws_cloudwatch_metric_alarm" "jobs_waiting" {
  alarm_name          = "${var.name}-jobs-waiting"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  evaluation_periods  = 1
  alarm_actions       = [aws_appautoscaling_policy.worker_up.arn]
  metric_query {
    id          = "waiting"
    expression  = "SUM(METRICS())"
    label       = "jobs waiting"
    return_data = true
  }
  dynamic "metric_query" {
    for_each = var.queue_names
    content {
      id = "q${metric_query.key}"
      metric {
        namespace   = "AWS/SQS"
        metric_name = "ApproximateNumberOfMessagesVisible"
        dimensions  = { QueueName = metric_query.value }
        period      = 60
        stat        = "Maximum"
      }
    }
  }
}
resource "aws_cloudwatch_metric_alarm" "jobs_none" {
  alarm_name          = "${var.name}-jobs-none"
  comparison_operator = "LessThanOrEqualToThreshold"
  threshold           = 0
  evaluation_periods  = 15
  alarm_actions       = [aws_appautoscaling_policy.worker_down.arn]
  metric_query {
    id          = "all"
    expression  = "SUM(METRICS())"
    label       = "jobs waiting or being worked on"
    return_data = true
  }
  dynamic "metric_query" {
    for_each = { for i, q in flatten([for n in var.queue_names : [{ q = n, m = "ApproximateNumberOfMessagesVisible" }, { q = n, m = "ApproximateNumberOfMessagesNotVisible" }]]) : i => q }
    content {
      id = "m${metric_query.key}"
      metric {
        namespace   = "AWS/SQS"
        metric_name = metric_query.value.m
        dimensions  = { QueueName = metric_query.value.q }
        period      = 60
        stat        = "Maximum"
      }
    }
  }
}

output "cluster_name" { value = aws_ecs_cluster.this.name }
output "cluster_arn" { value = aws_ecs_cluster.this.arn }
output "tasks_security_group_id" { value = aws_security_group.tasks.id }
output "service_names" { value = { core = aws_ecs_service.core.name, worker = aws_ecs_service.worker.name, llm = aws_ecs_service.llm.name } }
output "task_role_arns" { value = [aws_iam_role.core.arn, aws_iam_role.worker.arn, aws_iam_role.llm.arn, aws_iam_role.execution.arn] }
