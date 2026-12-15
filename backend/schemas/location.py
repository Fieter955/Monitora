from datetime import datetime
from enum import StrEnum
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from models.location import LocationKind


class MapElementKind(StrEnum):
    ROOM = "room"
    CORRIDOR = "corridor"
    STAIRS = "stairs"
    DOOR = "door"
    TOILET = "toilet"
    RACK = "rack"
    PARTITION = "partition"
    WALL = "wall"
    LABEL = "label"
    BUILDING = "building"
    MESS = "mess"
    GUARD_POST = "guard_post"
    ROOFTOP = "rooftop"
    ROAD = "road"
    PARKING = "parking"
    GATE = "gate"
    GREEN_ZONE = "green_zone"
    CUSTOM = "custom"


class MapShapeVariant(StrEnum):
    RECT = "rect"
    L_TOP_LEFT = "l_top_left"
    L_TOP_RIGHT = "l_top_right"
    L_BOTTOM_LEFT = "l_bottom_left"
    L_BOTTOM_RIGHT = "l_bottom_right"


LocationSubtype = Literal["", "mess", "guard_post", "rooftop"]


class LocationBase(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    kind: LocationKind
    subtype: LocationSubtype = ""
    parent_id: int | None = None
    sort_order: int = 0
    address: str = Field(default="", max_length=255)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    map_x: float | None = Field(default=None, ge=0, le=100)
    map_y: float | None = Field(default=None, ge=0, le=100)


class LocationCreate(LocationBase):
    model_config = ConfigDict(extra="forbid")


class LocationUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=160)
    subtype: LocationSubtype | None = None
    parent_id: int | None = None
    sort_order: int | None = None
    address: str | None = Field(default=None, max_length=255)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    map_x: float | None = Field(default=None, ge=0, le=100)
    map_y: float | None = Field(default=None, ge=0, le=100)


class LocationRead(LocationBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    updated_at: datetime


class MapElementItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    kind: MapElementKind
    label: str = Field(default="", max_length=160)
    category: str = Field(default="default", max_length=40)
    shape: MapShapeVariant = MapShapeVariant.RECT
    location_id: int | None = None
    preset_id: int | None = Field(default=None, ge=1)
    x: float = Field(ge=0, le=99.5)
    y: float = Field(ge=0, le=99.5)
    width: float = Field(ge=0.5, le=100)
    height: float = Field(ge=0.5, le=100)
    rotation: float = Field(default=0, ge=-360, le=360)
    cut_x: float | None = Field(default=None, ge=20, le=80)
    cut_y: float | None = Field(default=None, ge=20, le=80)

    @model_validator(mode="after")
    def validate_bounds(self) -> Self:
        if self.x + self.width > 100.5 or self.y + self.height > 100.5:
            raise ValueError("Elemen peta melebihi batas kanvas (0-100)")
        return self


class MapLayoutUpsert(BaseModel):
    model_config = ConfigDict(extra="forbid")

    canvas_width: int = Field(default=1600, ge=800, le=4000)
    canvas_height: int = Field(default=1000, ge=500, le=3000)
    grid_size: int = Field(default=2, ge=1, le=10)
    elements: list[MapElementItem] = Field(default_factory=list, max_length=300)


class MapLayoutRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    location_id: int
    canvas_width: int
    canvas_height: int
    grid_size: int
    elements: list[MapElementItem]
    updated_at: datetime


class LocationDeviceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    kind: str
    address: str
    floorplan_x: float | None
    floorplan_y: float | None
    monitoring_level: str


class RoomSplitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    new_room_name: str = Field(min_length=1, max_length=160)
    rename_original: str | None = Field(default=None, min_length=1, max_length=160)
    move_device_ids: list[int] = Field(default_factory=list, max_length=500)


class RoomSplitResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    original_room: LocationRead
    new_room: LocationRead
    moved_device_count: int


MapPresetScope = Literal["site", "floor"]


class MapPresetCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope: MapPresetScope
    label: str = Field(min_length=1, max_length=80)
    color: str = Field(default="blue", min_length=1, max_length=20)
    width: float = Field(default=16.0, ge=2, le=80)
    height: float = Field(default=12.0, ge=2, le=80)
    image_data_url: str | None = Field(default=None, max_length=500_000)


class MapPresetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    scope: str
    label: str
    color: str
    width: float
    height: float
    image_mime: str | None = None
    image_data: str | None = None
    created_at: datetime


class RoomMergeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_room_id: int
    merged_name: str | None = Field(default=None, min_length=1, max_length=160)


class RoomMergeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    merged_room: LocationRead
    removed_room_id: int
    moved_device_count: int
