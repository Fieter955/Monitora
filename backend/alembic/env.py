from logging.config import fileConfig

from sqlalchemy import engine_from_config, pool

from alembic import context
from core.config import settings
from db.base import Base
from models.ai_rag import (  # noqa: F401
    AiPendingAction,
    ChatMessage,
    ChatSession,
    RagChunk,
    RagDocument,
)
from models.alert_playbook import (  # noqa: F401
    AlertProblemType,
    AlertResolutionOption,
)
from models.alert_validation import AlertValidation  # noqa: F401
from models.archive import DataArchive, NasStorageConfig  # noqa: F401
from models.credential import CredentialProfile  # noqa: F401
from models.device import Device  # noqa: F401
from models.incident import IncidentRecord  # noqa: F401
from models.ip_discovery import (  # noqa: F401
    ConnectivityOutageEvent,
    DiscoveredIpEndpoint,
    IpActivityEvent,
)
from models.location import Location, MapLayout  # noqa: F401
from models.network import (  # noqa: F401
    DeviceObservation,
    NetworkLink,
    NetworkPort,
    PortExpectation,
)
from models.system_setting import SystemSetting  # noqa: F401
from models.user import User  # noqa: F401

config = context.config
config.set_main_option("sqlalchemy.url", settings.database_url)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=settings.database_url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
