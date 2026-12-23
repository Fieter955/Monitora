"""Endpoint API manajemen akun pengguna (khusus administrator)."""

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from api.deps import get_db, require_admin
from models.user import User
from schemas.auth import ApiMessage, UserRead
from schemas.user import AdminResetPasswordRequest, UserCreate, UserUpdate
from services.users import (
    create_user as create_user_svc,
)
from services.users import (
    list_users as list_users_svc,
)
from services.users import (
    reset_user_password as reset_user_password_svc,
)
from services.users import (
    update_user as update_user_svc,
)

router = APIRouter(prefix="/users", tags=["users"])


@router.get("", response_model=list[UserRead])
def list_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[User]:
    return list_users_svc(db)


@router.post("", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> User:
    return create_user_svc(payload, db)


@router.patch("/{user_id}", response_model=UserRead)
def update_user(
    user_id: int,
    payload: UserUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> User:
    return update_user_svc(user_id, payload, current_user, db)


@router.post("/{user_id}/reset-password", response_model=ApiMessage)
def reset_password(
    user_id: int,
    payload: AdminResetPasswordRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> ApiMessage:
    user = reset_user_password_svc(user_id, payload.new_password, db)
    return ApiMessage(message=f"Kata sandi untuk '{user.username}' berhasil direset")
