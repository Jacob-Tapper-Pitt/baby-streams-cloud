# Owners' accounts (RFC 0001): a Cognito user pool. The start page's form
# goes through core (USER_PASSWORD_AUTH), so there's no hosted UI.
variable "name" { type = string }

resource "aws_cognito_user_pool" "owners" {
  name                     = "${var.name}-owners"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  deletion_protection      = "INACTIVE"
  password_policy {
    minimum_length    = 8
    require_lowercase = false
    require_uppercase = false
    require_numbers   = true
    require_symbols   = false
  }
  verification_message_template {
    default_email_option = "CONFIRM_WITH_CODE"
    email_subject        = "Your Baby Streams code"
    email_message        = "Your code to confirm your Baby Streams account is {####}"
  }
  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }
}

resource "aws_cognito_user_pool_client" "site" {
  name                          = "${var.name}-site"
  user_pool_id                  = aws_cognito_user_pool.owners.id
  generate_secret               = false
  explicit_auth_flows           = ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  id_token_validity             = 60
  access_token_validity         = 60
  refresh_token_validity        = 30
  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "days"
  }
}

output "user_pool_id" { value = aws_cognito_user_pool.owners.id }
output "user_pool_arn" { value = aws_cognito_user_pool.owners.arn }
output "client_id" { value = aws_cognito_user_pool_client.site.id }
