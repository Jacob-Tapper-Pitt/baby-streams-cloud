# Once per AWS account, with your own credentials (CloudShell works):
#   cd infra/bootstrap && terraform init && terraform apply -var github_repo=<owner>/<repo>
#   (newer GitHub accounts: also -var github_owner_id=<id> -var github_repo_id=<id>)
# It makes: the Terraform state bucket; GitHub's OIDC identity provider; the
# role GitHub Actions deploys with (trusting only this repo's main branch).
# Its own state stays local (terraform.tfstate here: keep it, or import later).
terraform {
  required_version = ">= 1.10"
  required_providers { aws = { source = "hashicorp/aws", version = "~> 6.0" } }
}
provider "aws" { region = var.region }

variable "region" {
  type    = string
  default = "us-east-1"
}
variable "github_repo" {
  type        = string
  description = "owner/repo on GitHub, e.g. Jacob-Tapper-Pitt/baby-streams-cloud"
}
# Newer GitHub tokens name the owner and repository with their permanent
# numeric ids too ("repo:owner@123/repo@456:ref:refs/heads/main"); CloudTrail's
# refused AssumeRoleWithWebIdentity event shows them (docs/SETUP.md, Part 3).
variable "github_owner_id" {
  type    = string
  default = ""
}
variable "github_repo_id" {
  type    = string
  default = ""
}

locals {
  owner    = split("/", var.github_repo)[0]
  repo     = split("/", var.github_repo)[1]
  prefixes = concat(["repo:${var.github_repo}"], var.github_owner_id != "" && var.github_repo_id != "" ? ["repo:${local.owner}@${var.github_owner_id}/${local.repo}@${var.github_repo_id}"] : [])
  # main (the deploy) and the "aws" environment (destroy, scale), in either form
  subjects = flatten([for p in local.prefixes : ["${p}:ref:refs/heads/main", "${p}:environment:aws"]])
}

data "aws_caller_identity" "me" {}

resource "aws_s3_bucket" "state" {
  bucket        = "bs-tfstate-${data.aws_caller_identity.me.account_id}"
  force_destroy = false
}
resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}
resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "deploy" {
  name = "bs-github-deploy"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow"
    Action    = "sts:AssumeRoleWithWebIdentity"
    Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
    Condition = {
      StringEquals = { "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com" }
      StringLike   = { "token.actions.githubusercontent.com:sub" = local.subjects }
    }
  }] })
}
# Terraform creates IAM roles, networks and everything else, so the deploy
# role is administrator-equivalent. Only this repository's main branch (and
# its "aws" environment, for the manual workflows) can use it.
resource "aws_iam_role_policy_attachment" "deploy" {
  role       = aws_iam_role.deploy.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

output "state_bucket" { value = aws_s3_bucket.state.bucket }
output "deploy_role_arn" { value = aws_iam_role.deploy.arn }
