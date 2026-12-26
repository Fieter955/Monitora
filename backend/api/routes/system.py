from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db, require_admin
from models.user import User
from schemas.ai_ops import TelegramDispatchResponse
from schemas.system import (
    HealthStatus,
    IpTrackingPortItem,
    IpTrackingPortsUpdateRequest,
    RetentionPreviewRequest,
    RetentionPreviewResponse,
    RuntimeVerificationRead,
    SystemCapabilities,
    SystemSettingsRead,
    SystemSettingsUpdate,
    TelegramTestRequest,
)
from services.ai_telegram import send_test_telegram
from services.system import check_db_ready, get_system_capabilities
from services.system_settings import (
    apply_system_settings,
    get_system_settings_read,
    list_ip_tracking_ports,
    preview_retention_impact,
    update_ip_tracking_ports,
    verify_system_runtime,
)

router = APIRouter(prefix="/system", tags=["system"])
internal_router = APIRouter(tags=["internal"], include_in_schema=False)


@router.get("/capabilities", response_model=SystemCapabilities)
def capabilities(_: User = Depends(get_current_user)) -> SystemCapabilities:
    return get_system_capabilities()


@router.get("/settings", response_model=SystemSettingsRead)
def read_system_settings(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> SystemSettingsRead:
    return get_system_settings_read(db)


@router.post("/settings/preview", response_model=RetentionPreviewResponse)
def preview_settings(
    payload: RetentionPreviewRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> RetentionPreviewResponse:
    return preview_retention_impact(db, payload)


@router.put("/settings", response_model=SystemSettingsRead)
def save_system_settings(
    payload: SystemSettingsUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> SystemSettingsRead:
    return apply_system_settings(db, payload, current_user)


@router.post("/settings/verify", response_model=RuntimeVerificationRead)
def verify_settings_runtime(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> RuntimeVerificationRead:
    return verify_system_runtime(db)


@router.post("/settings/telegram/test", response_model=TelegramDispatchResponse)
def test_telegram_connection(
    payload: TelegramTestRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> TelegramDispatchResponse:
    return send_test_telegram(db, payload)


@router.get("/ip-tracking-ports", response_model=list[IpTrackingPortItem])
def get_ip_tracking_ports(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[IpTrackingPortItem]:
    return list_ip_tracking_ports(db)


@router.put("/ip-tracking-ports", response_model=list[IpTrackingPortItem])
def save_ip_tracking_ports(
    payload: IpTrackingPortsUpdateRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[IpTrackingPortItem]:
    return update_ip_tracking_ports(db, payload)


@internal_router.get("/ready", response_model=HealthStatus)
def ready(db: Session = Depends(get_db)) -> HealthStatus:
    return check_db_ready(db)
