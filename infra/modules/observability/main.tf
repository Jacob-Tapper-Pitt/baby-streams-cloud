# Watching it (RFC 0001, "Observability"): alarms by email, one dashboard, a budget.
variable "name" { type = string }
variable "region" { type = string }
variable "alert_email" { type = string }
variable "monthly_budget_usd" { type = number }
variable "dlq_name" { type = string }
variable "state_machine_arn" { type = string }
variable "api_name" { type = string }
variable "alb_arn_suffix" { type = string }
variable "core_tg_arn_suffix" { type = string }
variable "cluster_name" { type = string }
variable "queue_names" { type = list(string) }

resource "aws_sns_topic" "alerts" { name = "${var.name}-alerts" }
resource "aws_sns_topic_subscription" "email" {
  count     = var.alert_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

locals {
  alarms = {
    dead_letters = { ns = "AWS/SQS", metric = "ApproximateNumberOfMessagesVisible", dims = { QueueName = var.dlq_name }, stat = "Maximum", threshold = 0, text = "A background job failed three times (it's in the dead-letter queue)" }
    conversions  = { ns = "AWS/States", metric = "ExecutionsFailed", dims = { StateMachineArn = var.state_machine_arn }, stat = "Sum", threshold = 0, text = "An upload couldn't be converted" }
    api_errors   = { ns = "AWS/ApiGateway", metric = "5XXError", dims = { ApiName = var.api_name }, stat = "Sum", threshold = 10, text = "The API answered with errors more than 10 times in 5 minutes" }
  }
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  alarm_name          = "${var.name}-${each.key}"
  alarm_description   = each.value.text
  namespace           = each.value.ns
  metric_name         = each.value.metric
  dimensions          = each.value.dims
  statistic           = each.value.stat
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = each.value.threshold
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "core_down" {
  alarm_name          = "${var.name}-core-down"
  alarm_description   = "The core service has no healthy task: the rooms are unreachable"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HealthyHostCount"
  dimensions          = { LoadBalancer = var.alb_arn_suffix, TargetGroup = var.core_tg_arn_suffix }
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_dashboard" "this" {
  dashboard_name = var.name
  dashboard_body = jsonencode({ widgets = [
    { type = "metric", x = 0, y = 0, width = 12, height = 6, properties = { title = "API Gateway", region = var.region, stat = "Sum", period = 300,
      metrics = [["AWS/ApiGateway", "Count", "ApiName", var.api_name], [".", "4XXError", ".", "."], [".", "5XXError", ".", "."]] } },
    { type = "metric", x = 12, y = 0, width = 12, height = 6, properties = { title = "ECS CPU and memory", region = var.region, stat = "Average", period = 300,
      metrics = [for s in ["core", "worker", "llm"] : ["AWS/ECS", "CPUUtilization", "ClusterName", var.cluster_name, "ServiceName", s]] } },
    { type = "metric", x = 0, y = 6, width = 12, height = 6, properties = { title = "The AI (llm-proxy)", region = var.region, stat = "Sum", period = 300,
      metrics = [["BabyStreams", "Tokens", "Service", "llm", "Feature", "chat"], ["...", "subtitles"], ["...", "explain"]] } },
    { type = "metric", x = 12, y = 6, width = 12, height = 6, properties = { title = "Jobs waiting", region = var.region, stat = "Maximum", period = 60,
      metrics = [for q in var.queue_names : ["AWS/SQS", "ApproximateNumberOfMessagesVisible", "QueueName", q]] } },
    { type = "metric", x = 0, y = 12, width = 12, height = 6, properties = { title = "Uploads converted / failed", region = var.region, stat = "Sum", period = 300,
      metrics = [["AWS/States", "ExecutionsSucceeded", "StateMachineArn", var.state_machine_arn], [".", "ExecutionsFailed", ".", "."]] } },
  ] })
}

resource "aws_budgets_budget" "monthly" {
  count        = var.alert_email == "" ? 0 : 1
  name         = "${var.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}
