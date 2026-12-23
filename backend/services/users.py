"""Layanan CRUD akun pengguna dan perubahan kata sandi dengan proteksi anti-lockout admin."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from core.exceptions import (
    DuplicateDataError,
    InvalidCredentialsError,
    NotFoundError,
    UnprocessableEntityError,
)
from core.security import hash_password, verify_password
from models.user import User, UserRole
from schemas.user import UserCreate, UserUpdate


def list_users(db: Session) -> list[User]:
    """Mengambil daftar seluruh akun pengguna yang terdaftar di Monitora."""
    return list(
        db.scalars(select(User).order_by(User.role.asc(), User.username.asc()))
    )


def create_user(payload: UserCreate, db: Session) -> User:
    """Membuat akun pengguna baru dengan validasi keunikan username tanpa membedakan huruf besar."""
    existing = db.scalar(
        select(User).where(func.lower(User.username) == payload.username.casefold())
    )
    if existing is not None:
        raise DuplicateDataError(f"Nama pengguna '{payload.username}' sudah digunakan")

    user = User(
        username=payload.username,
        full_name=payload.full_name,
        password_hash=hash_password(payload.password),
        role=payload.role.value,
        is_active=payload.is_active,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _count_other_active_admins(db: Session, exclude_user_id: int) -> int:
    count = db.scalar(
        select(func.count())
        .select_from(User)
        .where(
            User.role == UserRole.ADMIN.value,
            User.is_active.is_(True),
            User.id != exclude_user_id,
        )
    )
    return int(count or 0)


def update_user(
    user_id: int,
    payload: UserUpdate,
    current_user: User,
    db: Session,
) -> User:
    """Memperbarui profil, peran, atau status aktif pengguna dengan proteksi anti-lockout."""
    target = db.get(User, user_id)
    if target is None:
        raise NotFoundError("Pengguna tidak ditemukan")

    next_role = payload.role.value if payload.role is not None else target.role
    next_active = payload.is_active if payload.is_active is not None else target.is_active

    if target.id == current_user.id:
        if next_active is False:
            raise UnprocessableEntityError(
                "Anda tidak dapat menonaktifkan akun yang sedang digunakan"
            )
        if next_role != UserRole.ADMIN.value and target.role == UserRole.ADMIN.value:
            raise UnprocessableEntityError(
                "Anda tidak dapat menurunkan peran akun administrator yang sedang digunakan"
            )

    was_active_admin = target.role == UserRole.ADMIN.value and target.is_active
    remains_active_admin = next_role == UserRole.ADMIN.value and next_active
    if was_active_admin and not remains_active_admin:
        if _count_other_active_admins(db, target.id) == 0:
            raise UnprocessableEntityError(
                "Minimal harus ada satu akun administrator aktif di sistem"
            )

    if payload.full_name is not None:
        target.full_name = payload.full_name
    target.role = next_role
    target.is_active = next_active

    db.commit()
    db.refresh(target)
    return target


def reset_user_password(user_id: int, new_password: str, db: Session) -> User:
    """Mereset kata sandi akun pengguna oleh administrator."""
    target = db.get(User, user_id)
    if target is None:
        raise NotFoundError("Pengguna tidak ditemukan")

    target.password_hash = hash_password(new_password)
    db.commit()
    db.refresh(target)
    return target


def change_own_password(
    current_user: User,
    current_password: str,
    new_password: str,
    db: Session,
) -> None:
    """Mengubah kata sandi akun sendiri setelah memverifikasi kata sandi saat ini."""
    if not verify_password(current_password, current_user.password_hash):
        raise InvalidCredentialsError("Kata sandi saat ini tidak sesuai")
    if current_password == new_password:
        raise UnprocessableEntityError(
            "Kata sandi baru harus berbeda dari kata sandi saat ini"
        )

    current_user.password_hash = hash_password(new_password)
    db.commit()
