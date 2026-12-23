from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db
from models.user import User, UserRole
from schemas.reports import ReportPeriod, ReportSummaryRead
from services.reports import generate_report_summary, generate_status_csv

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/summary", response_model=ReportSummaryRead)
def report_summary(
    period: ReportPeriod = Query(default="7d"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ReportSummaryRead:
    is_admin = current_user.role == UserRole.ADMIN.value
    return generate_report_summary(db, period=period, is_admin=is_admin)


@router.get("/status.csv")
def status_report(
    period: ReportPeriod = Query(default="24h"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    is_admin = current_user.role == UserRole.ADMIN.value
    content, filename = generate_status_csv(db, period=period, is_admin=is_admin)
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
