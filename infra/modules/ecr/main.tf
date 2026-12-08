# The images (RFC 0001): core (also the worker's) and the llm-proxy.
variable "name" { type = string }

resource "aws_ecr_repository" "repo" {
  for_each             = toset(["core", "llm-proxy"])
  name                 = "${var.name}/${each.key}"
  image_tag_mutability = "MUTABLE"
  force_delete         = true
  image_scanning_configuration { scan_on_push = true }
}

resource "aws_ecr_lifecycle_policy" "keep" {
  for_each   = aws_ecr_repository.repo
  repository = each.value.name
  policy = jsonencode({ rules = [{
    rulePriority = 1, description = "keep the last 10 images",
    selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 10 },
    action       = { type = "expire" }
  }] })
}

output "core_url" { value = aws_ecr_repository.repo["core"].repository_url }
output "llm_proxy_url" { value = aws_ecr_repository.repo["llm-proxy"].repository_url }
