from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from api.deps import get_current_user, get_db, require_admin
from models.location import Location, MapElementPreset, MapLayout
from models.user import User
from schemas.location import (
    LocationCreate,
    LocationDeviceRead,
    LocationRead,
    LocationUpdate,
    MapLayoutRead,
    MapLayoutUpsert,
    MapPresetCreate,
    MapPresetRead,
    MapPresetScope,
    RoomMergeRequest,
    RoomMergeResponse,
    RoomSplitRequest,
    RoomSplitResponse,
)
from services.location import (
    create_location as create_location_svc,
)
from services.location import (
    delete_location as delete_location_svc,
)
from services.location import (
    delete_map_layout as delete_map_layout_svc,
)
from services.location import (
    get_location_devices,
)
from services.location import (
    list_locations as list_locations_svc,
)
from services.location import (
    list_map_layouts as list_map_layouts_svc,
)
from services.location import (
    update_location as update_location_svc,
)
from services.location import (
    upsert_map_layout as upsert_map_layout_svc,
)
from services.location_renovation import (
    merge_rooms as merge_rooms_svc,
)
from services.location_renovation import (
    split_room as split_room_svc,
)
from services.map_preset import (
    create_preset as create_preset_svc,
)
from services.map_preset import (
    delete_preset as delete_preset_svc,
)
from services.map_preset import (
    list_presets as list_presets_svc,
)

router = APIRouter(prefix="/locations", tags=["locations"])


@router.get("", response_model=list[LocationRead])
def list_locations(
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> list[Location]:
    return list_locations_svc(db)[offset : offset + limit]


@router.post("", response_model=LocationRead, status_code=status.HTTP_201_CREATED)
def create_location(
    payload: LocationCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Location:
    return create_location_svc(payload, db)


@router.patch("/{location_id}", response_model=LocationRead)
def update_location(
    location_id: int,
    payload: LocationUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Location:
    return update_location_svc(location_id, payload, db)


@router.delete("/{location_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_location(
    location_id: int,
    cascade: bool = Query(default=False),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    delete_location_svc(location_id, db, cascade=cascade)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/map-presets", response_model=list[MapPresetRead])
def list_map_presets(
    scope: MapPresetScope | None = Query(default=None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> list[MapElementPreset]:
    return list_presets_svc(scope, db)


@router.post("/map-presets", response_model=MapPresetRead, status_code=status.HTTP_201_CREATED)
def create_map_preset(
    payload: MapPresetCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> MapElementPreset:
    return create_preset_svc(payload, db)


@router.delete("/map-presets/{preset_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_map_preset(
    preset_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    delete_preset_svc(preset_id, db)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/layouts", response_model=list[MapLayoutRead])
def list_map_layouts(
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> list[MapLayout]:
    return list_map_layouts_svc(db)[offset : offset + limit]


@router.put("/{location_id}/layout", response_model=MapLayoutRead)
def upsert_map_layout(
    location_id: int,
    payload: MapLayoutUpsert,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> MapLayout:
    return upsert_map_layout_svc(location_id, payload, db)


@router.delete("/{location_id}/layout", status_code=status.HTTP_204_NO_CONTENT)
def delete_map_layout(
    location_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    delete_map_layout_svc(location_id, db)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{location_id}/devices", response_model=list[LocationDeviceRead])
def location_devices(
    location_id: int,
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> list[dict]:
    return get_location_devices(location_id, db)[offset : offset + limit]


@router.post(
    "/{location_id}/split",
    response_model=RoomSplitResponse,
    status_code=status.HTTP_201_CREATED,
)
def split_room(
    location_id: int,
    payload: RoomSplitRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> RoomSplitResponse:
    return split_room_svc(location_id, payload, db)


@router.post("/{location_id}/merge", response_model=RoomMergeResponse)
def merge_rooms(
    location_id: int,
    payload: RoomMergeRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> RoomMergeResponse:
    return merge_rooms_svc(location_id, payload, db)
