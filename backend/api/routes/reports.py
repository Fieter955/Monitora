from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db
from models.user import User, UserRole
from services.reports import generate_status_csv

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/status.csv")
def status_report(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    is_admin = current_user.role == UserRole.ADMIN.value
    content, filename = generate_status_csv(db, is_admin=is_admin)
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
