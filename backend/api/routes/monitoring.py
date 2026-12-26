from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db, require_admin
from models.user import User, UserRole
from schemas.monitoring import (
    AlertRead,
    AlertValidateRequest,
    AlertValidationRead,
    DiscoveryTargetGroup,
    MonitoringSummary,
)
from schemas.telemetry import (
    HypervisorFilter,
    TelemetryCategory,
    TelemetryDashboardRead,
    TelemetryRangeKey,
)
from services.alert_validation import (
    list_alert_validations,
    revoke_alert_validation,
    validate_alert,
)
from services.monitoring import (
    get_alerts,
    get_blackbox_discovery,
    get_gateway_discovery,
    get_icmp_discovery,
    get_monitoring_summary,
    get_node_discovery,
    get_snmp_discovery,
    get_windows_discovery,
)
from services.telemetry import get_device_telemetry, get_telemetry_dashboard

router = APIRouter(prefix="/monitoring", tags=["monitoring"])
internal_router = APIRouter(
    prefix="/internal/prometheus", tags=["internal"], include_in_schema=False
)


@router.get("/summary", response_model=MonitoringSummary)
def summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> MonitoringSummary:
    return get_monitoring_summary(db, is_admin=current_user.role == UserRole.ADMIN.value)


@router.get("/alerts", response_model=list[AlertRead])
def alerts(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    state: str | None = Query(default=None, pattern="^(pending|firing)$"),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> list[AlertRead]:
    is_admin = current_user.role == UserRole.ADMIN.value
    return get_alerts(db, state, is_admin=is_admin)[offset : offset + limit]


@router.get("/alerts/validations", response_model=list[AlertValidationRead])
def alert_validations(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[AlertValidationRead]:
    return list_alert_validations(db, active_only=True)


@router.post(
    "/alerts/validate",
    response_model=AlertValidationRead,
    status_code=status.HTTP_201_CREATED,
)
def validate_active_alert(
    payload: AlertValidateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AlertValidationRead:
    return validate_alert(db, payload, user=current_user)


@router.delete(
    "/alerts/validations/{validation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_alert_validation(
    validation_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    revoke_alert_validation(db, validation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/telemetry", response_model=TelemetryDashboardRead)
def telemetry_dashboard(
    category: TelemetryCategory = Query(default="services"),
    range_key: TelemetryRangeKey = Query(default="6h"),
    device_id: int | None = Query(default=None, ge=1),
    interface: str | None = Query(default=None, min_length=1, max_length=120),
    hypervisor: HypervisorFilter = Query(default="all"),
    parent_device_id: int | None = Query(default=None, ge=1),
    since_unix: int | None = Query(default=None, ge=0),
    start_unix: int | None = Query(default=None, ge=0),
    end_unix: int | None = Query(default=None, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> TelemetryDashboardRead:
    return get_telemetry_dashboard(
        db,
        category=category,
        range_key=range_key,
        device_id=device_id,
        interface=interface,
        hypervisor=hypervisor,
        parent_device_id=parent_device_id,
        since_unix=since_unix,
        start_unix=start_unix,
        end_unix=end_unix,
        is_admin=current_user.role == UserRole.ADMIN.value,
    )


@router.get("/devices/{device_id}/telemetry", response_model=TelemetryDashboardRead)
def device_telemetry(
    device_id: int,
    range_key: TelemetryRangeKey = Query(default="1h"),
    since_unix: int | None = Query(default=None, ge=0),
    start_unix: int | None = Query(default=None, ge=0),
    end_unix: int | None = Query(default=None, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> TelemetryDashboardRead:
    return get_device_telemetry(
        db,
        device_id,
        range_key=range_key,
        since_unix=since_unix,
        start_unix=start_unix,
        end_unix=end_unix,
        is_admin=current_user.role == UserRole.ADMIN.value,
    )


@internal_router.get("/discovery/node", response_model=list[DiscoveryTargetGroup])
def node_discovery(db: Session = Depends(get_db)) -> list[dict]:
    return get_node_discovery(db)


@internal_router.get("/discovery/windows", response_model=list[DiscoveryTargetGroup])
def windows_discovery(db: Session = Depends(get_db)) -> list[dict]:
    return get_windows_discovery(db)


@internal_router.get("/discovery/blackbox", response_model=list[DiscoveryTargetGroup])
def blackbox_discovery(db: Session = Depends(get_db)) -> list[dict]:
    return get_blackbox_discovery(db)


@internal_router.get("/discovery/icmp", response_model=list[DiscoveryTargetGroup])
def icmp_discovery(db: Session = Depends(get_db)) -> list[dict]:
    return get_icmp_discovery(db)


@internal_router.get("/discovery/gateway", response_model=list[DiscoveryTargetGroup])
def gateway_discovery(db: Session = Depends(get_db)) -> list[dict]:
    return get_gateway_discovery(db)


@internal_router.get("/discovery/snmp", response_model=list[DiscoveryTargetGroup])
def snmp_discovery(db: Session = Depends(get_db)) -> list[dict]:
    return get_snmp_discovery(db)
