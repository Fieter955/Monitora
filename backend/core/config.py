from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Pantau Infrastruktur"
    app_env: str = "development"
    deployment_profile: str = "docker_full"
    app_secret_key: str = "development-secret-change-before-production"
    access_token_expire_minutes: int = 480
    cookie_secure: bool = False
    allowed_hosts: str = "localhost,127.0.0.1,backend,testserver"

    database_url: str = "sqlite:///./monitoring.db"
    prometheus_url: str = "http://localhost:9090"
    prometheus_admin_url: str = "http://prometheus:9090"
    thanos_compact_url: str = "http://thanos-compact:10902"
    runtime_config_dir: str = "/var/lib/monitora/runtime"
    prometheus_template_path: str = "/etc/monitora-templates/prometheus.yml"
    thanos_retention_raw: str = "30d"
    thanos_retention_5m: str = "180d"
    thanos_retention_1h: str = "3y"
    minio_endpoint: str = "http://minio:9000"
    minio_access_key: str = "thanos"
    minio_secret_key: str = ""
    minio_thanos_bucket: str = "thanos"
    minio_archive_bucket: str = "thanos-archive"
    archive_staging_dir: str = "./backups/archive-staging"
    archive_local_mount_dir: str = "./backups/nas-local"
    archive_max_upload_mb: int = 4096
    librenms_db_host: str = "librenms-db"
    librenms_db_port: int = 3306
    librenms_db_name: str = "librenms"
    librenms_db_user: str = "librenms"
    librenms_db_password: str = ""
    librenms_rrd_dir: str = "/var/lib/monitora/librenms-rrd"
    librenms_data_dir: str = "/var/lib/monitora/librenms-data"
    blackbox_exporter_url: str = "http://blackbox-exporter:9115"
    librenms_url: str = "http://localhost:8001"
    librenms_api_token: str = ""
    credential_encryption_key: str = ""
    network_sync_interval_seconds: int = 60
    network_stale_after_seconds: int = 180
    enable_librenms: bool = True
    enable_vmware: bool = False
    enable_advanced_topology: bool = True
    internet_probe_ip_targets: str = "1.1.1.1,8.8.8.8"
    internet_probe_dns_target: str = "1.1.1.1"
    internet_probe_https_target: str = "https://www.google.com/generate_204"
    seed_demo_data: bool = False

    admin_username: str = "admin"
    admin_password: str = "admin12345"
    admin_full_name: str = "Administrator Infrastruktur"

    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_chat_model: str = "openai/gpt-4o-mini"
    openrouter_embedding_model: str = "openai/text-embedding-3-small"
    embedding_dimension: int = 1536
    rag_top_k: int = 4
    ai_max_upload_size_mb: int = 10
    external_http_timeout: float = 60.0
    openrouter_max_keepalive_connections: int = 20

    snmp_exporter_url: str = "http://snmp-exporter:9116"
    monitora_server_ip: str = ""
    ai_auto_triage_enabled: bool = True
    ai_telegram_enabled: bool = False
    telegram_bot_token: str = ""
    telegram_bot_token_file: str = "/run/secrets/telegram_bot_token"
    telegram_chat_id: str = ""
    ai_telegram_cooldown_minutes: int = 15

    @property
    def allowed_host_list(self) -> list[str]:
        return [item.strip() for item in self.allowed_hosts.split(",") if item.strip()]

    @property
    def native_windows(self) -> bool:
        return self.deployment_profile == "windows_native"


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
