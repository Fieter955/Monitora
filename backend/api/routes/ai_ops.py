"""Router API khusus Admin untuk Auto-Triage Insiden, Memori Post-Mortem, Telegram, & Setup Doctor."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from api.deps import get_db, require_admin
from models.user import User
from schemas.ai_ops import (
    AutoTriageSnapshotResponse,
    IncidentPostmortemUpdateRequest,
    IncidentRecordPageResponse,
    IncidentRecordRead,
    IncidentStatusFilter,
    SetupDoctorReportResponse,
    TelegramDispatchResponse,
    TelegramNotifyRequest,
)
from services.ai_auto_triage import get_active_triage_snapshot
from services.ai_incident_memory import list_incident_records, update_incident_postmortem
from services.ai_setup_doctor import run_device_setup_doctor
from services.ai_telegram import send_manual_telegram_brief

router = APIRouter(prefix="/ai", tags=["ai"])


@router.get("/triage/active", response_model=AutoTriageSnapshotResponse)
def ai_triage_active(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> AutoTriageSnapshotResponse:
    return get_active_triage_snapshot(db, refresh=False)


@router.post("/triage/refresh", response_model=AutoTriageSnapshotResponse)
def ai_triage_refresh(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> AutoTriageSnapshotResponse:
    return get_active_triage_snapshot(db, refresh=True)


@router.post("/triage/notify-telegram", response_model=TelegramDispatchResponse)
def ai_triage_notify_telegram(
    payload: TelegramNotifyRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> TelegramDispatchResponse:
    snapshot = get_active_triage_snapshot(db, refresh=False)
    return send_manual_telegram_brief(db, payload, snapshot)


@router.get("/incidents", response_model=IncidentRecordPageResponse)
def ai_incidents_list(
    status: IncidentStatusFilter = "all",
    device_id: int | None = Query(default=None, ge=1),
    search: str = Query(default="", max_length=120),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> IncidentRecordPageResponse:
    return list_incident_records(
        db,
        status_filter=status,
        device_id=device_id,
        search=search,
        limit=limit,
        offset=offset,
    )


@router.patch("/incidents/{incident_id}/postmortem", response_model=IncidentRecordRead)
def ai_incident_postmortem_update(
    incident_id: int,
    payload: IncidentPostmortemUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> IncidentRecordRead:
    return update_incident_postmortem(db, incident_id, payload, current_user)


@router.get("/doctor/devices/{device_id}", response_model=SetupDoctorReportResponse)
def ai_doctor_device_setup(
    device_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> SetupDoctorReportResponse:
    return run_device_setup_doctor(db, device_id)
