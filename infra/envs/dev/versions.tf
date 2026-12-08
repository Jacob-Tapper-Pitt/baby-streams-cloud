terraform {
  required_version = ">= 1.10"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    random  = { source = "hashicorp/random", version = "~> 3.6" }
    tls     = { source = "hashicorp/tls", version = "~> 4.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.4" }
  }
  # The state bucket comes from infra/bootstrap; its name is given at init:
  #   terraform init -backend-config="bucket=<state bucket>"
  backend "s3" {
    key          = "baby-streams/dev.tfstate"
    region       = "us-east-1"
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "baby-streams", Environment = "dev" } }
}
