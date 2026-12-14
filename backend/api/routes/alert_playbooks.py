from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db, require_admin
from models.user import User, UserRole
from schemas.alert_playbook import (
    AlertProblemTypeCreate,
    AlertProblemTypeRead,
    AlertProblemTypeUpdate,
)
from services.alert_playbook import (
    create_playbook,
    delete_playbook,
    list_playbooks,
    update_playbook,
)

router = APIRouter(prefix="/alerts", tags=["alerts"])


@router.get("/playbooks", response_model=list[AlertProblemTypeRead])
def get_playbooks(
    category: str | None = Query(default=None, max_length=32),
    search: str | None = Query(default=None, max_length=120),
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[AlertProblemTypeRead]:
    is_admin = current_user.role == UserRole.ADMIN.value
    return list_playbooks(
        db,
        category=category,
        search=search,
        include_inactive=include_inactive and is_admin,
    )


@router.post(
    "/playbooks",
    response_model=AlertProblemTypeRead,
    status_code=status.HTTP_201_CREATED,
)
def post_playbook(
    payload: AlertProblemTypeCreate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> AlertProblemTypeRead:
    return create_playbook(db, payload)


@router.put("/playbooks/{problem_id}", response_model=AlertProblemTypeRead)
def put_playbook(
    problem_id: int,
    payload: AlertProblemTypeUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> AlertProblemTypeRead:
    return update_playbook(db, problem_id, payload)


@router.delete("/playbooks/{problem_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_playbook(
    problem_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> Response:
    delete_playbook(db, problem_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
