"""Router API manajemen NAS, arsip rentang tanggal, full snapshot, dan mount/unmount."""

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db, require_admin
from models.user import User
from schemas.archive import (
    ArchiveCreateRequest,
    ArchivePreviewRequest,
    ArchivePreviewResponse,
    DataArchiveRead,
    MountedArchiveSummaryResponse,
    NasConfigRead,
    NasConfigUpdate,
    NasScanResponse,
    NasTestRequest,
    NasTestResponse,
    SnapshotCreateRequest,
)
from services.archive_manager import (
    create_full_snapshot,
    create_range_archive,
    delete_archive,
    get_archive_read,
    get_mounted_archives_summary,
    get_nas_config_read,
    list_archives,
    mount_archive,
    prepare_archive_download,
    preview_archive,
    save_nas_config,
    scan_nas_archives,
    test_nas_config,
    unmount_archive,
    upload_archive_bundle,
)

router = APIRouter(prefix="/archives", tags=["archives"])


@router.get("/nas-config", response_model=NasConfigRead)
def read_nas_config(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> NasConfigRead:
    return get_nas_config_read(db)


@router.put("/nas-config", response_model=NasConfigRead)
def update_nas_config(
    payload: NasConfigUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> NasConfigRead:
    return save_nas_config(db, payload, current_user)


@router.post("/nas-config/test", response_model=NasTestResponse)
def test_nas_connection(
    payload: NasTestRequest | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> NasTestResponse:
    return test_nas_config(db, payload)


@router.post("/preview", response_model=ArchivePreviewResponse)
def preview_range_archive(
    payload: ArchivePreviewRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> ArchivePreviewResponse:
    return preview_archive(db, payload)


@router.get("/mounted-summary", response_model=MountedArchiveSummaryResponse)
def mounted_summary(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> MountedArchiveSummaryResponse:
    return get_mounted_archives_summary(db)


@router.get("", response_model=list[DataArchiveRead])
def archives_list(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[DataArchiveRead]:
    return list_archives(db)


@router.post("", response_model=DataArchiveRead, status_code=status.HTTP_202_ACCEPTED)
def archives_create(
    payload: ArchiveCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> DataArchiveRead:
    return create_range_archive(db, payload, current_user)


@router.post("/snapshots", response_model=DataArchiveRead, status_code=status.HTTP_202_ACCEPTED)
def snapshots_create(
    payload: SnapshotCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> DataArchiveRead:
    return create_full_snapshot(db, payload, current_user)


@router.post("/scan-nas", response_model=NasScanResponse)
def archives_scan_nas(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> NasScanResponse:
    return scan_nas_archives(db)


@router.post("/upload", response_model=DataArchiveRead, status_code=status.HTTP_201_CREATED)
def archives_upload(
    file: UploadFile = File(...),
    push_to_nas: bool = Form(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> DataArchiveRead:
    return upload_archive_bundle(db, file, current_user, push_to_nas=push_to_nas)


@router.get("/{archive_id}", response_model=DataArchiveRead)
def archive_detail(
    archive_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> DataArchiveRead:
    return get_archive_read(db, archive_id)


@router.get("/{archive_id}/download")
def archive_download(
    archive_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> StreamingResponse:
    filename, stream = prepare_archive_download(db, archive_id)
    return StreamingResponse(
        stream,
        media_type="application/gzip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post(
    "/{archive_id}/mount",
    response_model=DataArchiveRead,
    status_code=status.HTTP_202_ACCEPTED,
)
def archive_mount(
    archive_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> DataArchiveRead:
    return mount_archive(db, archive_id, current_user)


@router.post(
    "/{archive_id}/unmount",
    response_model=DataArchiveRead,
    status_code=status.HTTP_202_ACCEPTED,
)
def archive_unmount(
    archive_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> DataArchiveRead:
    return unmount_archive(db, archive_id)


@router.delete("/{archive_id}", status_code=status.HTTP_204_NO_CONTENT)
def archive_delete(
    archive_id: int,
    delete_remote: bool = Query(default=False),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    delete_archive(db, archive_id, delete_remote=delete_remote)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
