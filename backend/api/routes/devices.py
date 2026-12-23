from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db, require_admin
from models.credential import CredentialProfile
from models.device import Device
from models.user import User, UserRole
from schemas.credential import CredentialProfileRead
from schemas.device import (
    BulkPlacementUpdate,
    DeviceCreate,
    DeviceMaintenanceRequest,
    DeviceRead,
    DeviceReplaceRequest,
    DeviceReplaceResponse,
    DeviceUpdate,
    WebProbeRequest,
    WebProbeResponse,
)
from services.device import (
    bulk_place_devices,
    get_device_for_user,
    list_credential_profiles,
    permanently_delete_device,
    restore_device,
    set_device_maintenance,
)
from services.device import (
    create_device as create_device_svc,
)
from services.device import (
    delete_device as delete_device_svc,
)
from services.device import (
    list_devices as list_devices_svc,
)
from services.device import (
    replace_device as replace_device_svc,
)
from services.device import (
    update_device as update_device_svc,
)
from services.probes import http_blackbox_probe
from services.telemetry import clear_telemetry_cache

router = APIRouter(prefix="/devices", tags=["devices"])


@router.get("", response_model=list[DeviceRead])
def list_devices(
    include_archived: bool = Query(default=False),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[Device] | list[DeviceRead]:
    is_admin = current_user.role == UserRole.ADMIN.value
    return list_devices_svc(
        db, is_admin=is_admin, include_archived=include_archived and is_admin
    )[offset : offset + limit]


@router.post("/probe-web", response_model=WebProbeResponse)
def probe_web_url(
    payload: WebProbeRequest,
    _: User = Depends(require_admin),
) -> WebProbeResponse:
    result = http_blackbox_probe(payload.web_url)
    return WebProbeResponse(
        reachable=result.reachable,
        status=result.status,
        reason=result.reason,
        latency_ms=result.latency_ms,
        http_status_code=result.http_status_code,
        ssl_expiry_days=result.ssl_expiry_days,
    )


@router.patch("/bulk-placement", response_model=list[DeviceRead])
def bulk_place_devices_api(
    payload: BulkPlacementUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[Device]:
    return bulk_place_devices(payload, db)


@router.get("/credentials/profiles", response_model=list[CredentialProfileRead])
def list_credentials(
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[CredentialProfile]:
    return list_credential_profiles(db)[offset : offset + limit]


@router.post("", response_model=DeviceRead, status_code=status.HTTP_201_CREATED)
def create_device(
    payload: DeviceCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Device:
    created = create_device_svc(payload, db)
    clear_telemetry_cache()
    return created


@router.get("/{device_id}", response_model=DeviceRead)
def get_device(
    device_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Device | DeviceRead:
    is_admin = current_user.role == UserRole.ADMIN.value
    return get_device_for_user(device_id, db, is_admin=is_admin)


@router.patch("/{device_id}", response_model=DeviceRead)
def update_device(
    device_id: int,
    payload: DeviceUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Device:
    updated = update_device_svc(device_id, payload, db)
    clear_telemetry_cache()
    return updated


@router.post("/{device_id}/maintenance", response_model=DeviceRead)
def update_device_maintenance(
    device_id: int,
    payload: DeviceMaintenanceRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Device:
    updated = set_device_maintenance(device_id, payload, db)
    clear_telemetry_cache()
    return updated


@router.post("/{device_id}/restore", response_model=DeviceRead)
def restore_archived_device(
    device_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Device:
    restored = restore_device(device_id, db)
    clear_telemetry_cache()
    return restored


@router.post("/{device_id}/replace", response_model=DeviceReplaceResponse)
def replace_device(
    device_id: int,
    payload: DeviceReplaceRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> DeviceReplaceResponse:
    result = replace_device_svc(device_id, payload, db)
    clear_telemetry_cache()
    return result


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_device(
    device_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    delete_device_svc(device_id, db)
    clear_telemetry_cache()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/{device_id}/permanent", status_code=status.HTTP_204_NO_CONTENT)
def delete_device_permanent(
    device_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    permanently_delete_device(device_id, db)
    clear_telemetry_cache()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
