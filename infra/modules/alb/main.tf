# The internal Application Load Balancer (RFC 0001): reached only by
# CloudFront's VPC origin (/socket.io, /live, /link), API Gateway's VPC link
# (/api), and the pipeline's register Lambda (/internal, from inside the VPC).
# Anything without the origin-verify header is refused.
variable "name" { type = string }
variable "vpc_id" { type = string }
variable "vpc_cidr" { type = string }
variable "subnet_ids" { type = list(string) }
variable "origin_secret" {
  type      = string
  sensitive = true
}

# CloudFront's VPC origin connects from CloudFront's own addresses (its
# origin-facing managed prefix list), not from inside the VPC.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "alb" {
  name_prefix = "${var.name}-alb-"
  vpc_id      = var.vpc_id
  ingress {
    description = "the API Gateway VPC link and the register Lambda: inside the VPC"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }
  ingress {
    description     = "the CloudFront VPC origin (CloudFront origin-facing addresses); the origin header rule still applies"
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.vpc_cidr]
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_lb" "this" {
  name               = "${var.name}-internal"
  internal           = true
  load_balancer_type = "application"
  subnets            = var.subnet_ids
  security_groups    = [aws_security_group.alb.id]
  idle_timeout       = 120 # long enough for Socket.io's pings and streamed answers
}

resource "aws_lb_target_group" "core" {
  name                 = "${var.name}-core"
  port                 = 3000
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.vpc_id
  deregistration_delay = 30
  health_check {
    path                = "/api/health"
    matcher             = "200"
    interval            = 15
    healthy_threshold   = 2
    unhealthy_threshold = 4
  }
}

resource "aws_lb_target_group" "llm" {
  name                 = "${var.name}-llm"
  port                 = 8080
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.vpc_id
  deregistration_delay = 30
  health_check {
    path                = "/healthz" # healthy once vLLM has the model loaded
    matcher             = "200"
    interval            = 30
    healthy_threshold   = 2
    unhealthy_threshold = 10
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Forbidden"
      status_code  = "403"
    }
  }
}

resource "aws_lb_listener_rule" "internal" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.core.arn
  }
  condition {
    path_pattern { values = ["/internal/*"] }
  }
  condition {
    source_ip { values = [var.vpc_cidr] }
  }
}

resource "aws_lb_listener_rule" "llm" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 20
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.llm.arn
  }
  condition {
    path_pattern { values = ["/api/v1/llm/*", "/api/v1/usage"] }
  }
  condition {
    http_header {
      http_header_name = "X-BS-Origin-Verify"
      values           = [var.origin_secret]
    }
  }
}

resource "aws_lb_listener_rule" "core" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 30
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.core.arn
  }
  condition {
    http_header {
      http_header_name = "X-BS-Origin-Verify"
      values           = [var.origin_secret]
    }
  }
}

output "arn" { value = aws_lb.this.arn }
output "dns_name" { value = aws_lb.this.dns_name }
output "listener_arn" { value = aws_lb_listener.http.arn }
output "security_group_id" { value = aws_security_group.alb.id }
output "core_target_group_arn" { value = aws_lb_target_group.core.arn }
output "llm_target_group_arn" { value = aws_lb_target_group.llm.arn }
output "core_target_group_suffix" { value = aws_lb_target_group.core.arn_suffix }
output "arn_suffix" { value = aws_lb.this.arn_suffix }
