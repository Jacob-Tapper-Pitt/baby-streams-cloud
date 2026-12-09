variable "region" {
  type    = string
  default = "us-east-1"
}
variable "name" {
  type    = string
  default = "bs"
}
variable "image_tag" {
  type        = string
  default     = "latest"
  description = "The images' tag (the deploy workflow passes the commit's SHA)"
}
variable "private_tasks" {
  type        = bool
  default     = false
  description = "Tasks in private subnets behind a NAT gateway (about $33 a month more). Off: public IPs, nothing allowed in from outside."
}
variable "vllm_image" {
  type        = string
  default     = "public.ecr.aws/q9t5s3a7/vllm-cpu-release-repo:latest"
  description = "vLLM's CPU image (check docs.vllm.ai for the current one; pin a version)"
}
variable "llm_model" {
  type    = string
  default = "Qwen/Qwen2.5-1.5B-Instruct"
}
variable "llm_cpu" {
  type    = number
  default = 8192
}
variable "llm_memory" {
  type    = number
  default = 16384
}
variable "llm_max" {
  type        = number
  default     = 2
  description = "The most llm tasks the autoscaler may run (the scale workflow sets the least)"
}
variable "worker_max" {
  type    = number
  default = 2
}
variable "monthly_token_quota" {
  type    = number
  default = 2000000
}
variable "translate_enabled" {
  type        = bool
  default     = false
  description = "Amazon Translate as the backup translator (AWS's paid plan only)"
}
variable "transcribe_enabled" {
  type        = bool
  default     = false
  description = "Amazon Transcribe for subtitles from speech (AWS's paid plan only)"
}
variable "opensubtitles_api_key" {
  type      = string
  default   = ""
  sensitive = true
}
variable "cloudflare_turn_key_id" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Cloudflare Realtime TURN key id: a relay for calls between networks that can't connect directly"
}
variable "cloudflare_turn_api_token" {
  type      = string
  default   = ""
  sensitive = true
}
variable "alert_email" {
  type    = string
  default = ""
}
variable "monthly_budget_usd" {
  type    = number
  default = 40
}
variable "llm_shm_tmpfs" {
  type        = bool
  default     = false
  description = "Give vLLM a 2 GiB /dev/shm (turn on if its log says shared memory is too small)"
}
