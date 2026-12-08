output "site_url" { value = "https://${module.edge.domain_name}" }
output "web_bucket" { value = module.data.web_bucket.bucket }
output "distribution_id" { value = module.edge.distribution_id }
output "ecr_core" { value = module.ecr.core_url }
output "ecr_llm_proxy" { value = module.ecr.llm_proxy_url }
output "cluster" { value = module.ecs.cluster_name }
output "services" { value = module.ecs.service_names }
