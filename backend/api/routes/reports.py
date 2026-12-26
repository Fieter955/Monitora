from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db, require_admin
from models.user import User, UserRole
from schemas.reports import (
    ConnectionReportResponse,
    IpActivityReportResponse,
    IpEventTypeFilter,
    IpScanTriggerResponse,
    ReportPeriod,
    ReportSummaryRead,
)
from services.ip_discovery import sync_all_gateway_ip_discovery
from services.report_exports import (
    generate_connection_report,
    generate_connections_csv,
    generate_ip_activity_csv,
    generate_ip_activity_report,
)
from services.reports import generate_report_summary, generate_status_csv

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/summary", response_model=ReportSummaryRead)
def report_summary(
    period: ReportPeriod = Query(default="7d"),
    start_unix: int | None = Query(default=None, ge=0),
    end_unix: int | None = Query(default=None, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ReportSummaryRead:
    is_admin = current_user.role == UserRole.ADMIN.value
    return generate_report_summary(
        db, period=period, start_unix=start_unix, end_unix=end_unix, is_admin=is_admin
    )


@router.get("/status.csv")
def status_report(
    period: ReportPeriod = Query(default="24h"),
    start_unix: int | None = Query(default=None, ge=0),
    end_unix: int | None = Query(default=None, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    is_admin = current_user.role == UserRole.ADMIN.value
    content, filename = generate_status_csv(
        db, period=period, start_unix=start_unix, end_unix=end_unix, is_admin=is_admin
    )
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/connections", response_model=ConnectionReportResponse)
def connection_report(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> ConnectionReportResponse:
    return generate_connection_report(db)


@router.get("/connections.csv")
def connection_report_csv(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    content, filename = generate_connections_csv(db)
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/ip-activity", response_model=IpActivityReportResponse)
def ip_activity_report(
    period: ReportPeriod = Query(default="7d"),
    start_unix: int | None = Query(default=None, ge=0),
    end_unix: int | None = Query(default=None, ge=0),
    gateway_device_id: int | None = Query(default=None, ge=1),
    port_name: str | None = Query(default=None, max_length=160),
    event_type: IpEventTypeFilter = Query(default="all"),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> IpActivityReportResponse:
    return generate_ip_activity_report(
        db,
        period=period,
        start_unix=start_unix,
        end_unix=end_unix,
        gateway_device_id=gateway_device_id,
        port_name=port_name,
        event_type=event_type,
    )


@router.get("/ip-activity.csv")
def ip_activity_report_csv(
    period: ReportPeriod = Query(default="7d"),
    start_unix: int | None = Query(default=None, ge=0),
    end_unix: int | None = Query(default=None, ge=0),
    gateway_device_id: int | None = Query(default=None, ge=1),
    port_name: str | None = Query(default=None, max_length=160),
    event_type: IpEventTypeFilter = Query(default="all"),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    content, filename = generate_ip_activity_csv(
        db,
        period=period,
        start_unix=start_unix,
        end_unix=end_unix,
        gateway_device_id=gateway_device_id,
        port_name=port_name,
        event_type=event_type,
    )
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/ip-activity/scan", response_model=IpScanTriggerResponse)
def trigger_ip_scan(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> IpScanTriggerResponse:
    counts = sync_all_gateway_ip_discovery(db, notify_telegram=True)
    return IpScanTriggerResponse(
        appeared=counts["appeared"],
        disappeared=counts["disappeared"],
        reconnected=counts["reconnected"],
        message=(
            f"Pemindaian ARP selesai: {counts['appeared']} IP baru, "
            f"{counts['disappeared']} IP hilang, {counts['reconnected']} nyambung kembali."
        ),
    )
