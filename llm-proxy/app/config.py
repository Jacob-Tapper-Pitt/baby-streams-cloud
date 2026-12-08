"""Settings, from the environment only (Terraform sets them on the ECS task)."""
import os
from dataclasses import dataclass, field


@dataclass
class Config:
    vllm_url: str = field(default_factory=lambda: os.environ.get("VLLM_URL", "http://127.0.0.1:8000").rstrip("/"))
    model: str = field(default_factory=lambda: os.environ.get("LLM_MODEL", "Qwen/Qwen2.5-1.5B-Instruct"))
    table_usage: str = field(default_factory=lambda: os.environ.get("TABLE_USAGE", "bs-usage"))
    region: str = field(default_factory=lambda: os.environ.get("AWS_REGION", "us-east-1"))
    internal_secret: str = field(default_factory=lambda: os.environ.get("INTERNAL_SECRET", ""))
    origin_secret: str = field(default_factory=lambda: os.environ.get("ORIGIN_VERIFY_SECRET", ""))
    monthly_quota: int = field(default_factory=lambda: int(os.environ.get("MONTHLY_TOKEN_QUOTA", "2000000")))
    concurrency: int = field(default_factory=lambda: int(os.environ.get("LLM_CONCURRENCY", "8")))
    per_tenant: int = field(default_factory=lambda: int(os.environ.get("LLM_PER_TENANT", "4")))
    metrics_namespace: str = field(default_factory=lambda: os.environ.get("METRICS_NAMESPACE", "BabyStreams"))
