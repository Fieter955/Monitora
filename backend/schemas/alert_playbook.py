from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

AlertCategory = Literal["network", "web", "server", "cctv", "other"]
AlertSeverity = Literal["critical", "warning"]


class AlertResolutionOptionInput(BaseModel):
    id: int | None = None
    title: str = Field(min_length=2, max_length=240)
    steps: str = Field(default="", max_length=2000)
    sort_order: int = 0
    is_active: bool = True

    @field_validator("title", "steps")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()


class AlertResolutionOptionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    problem_type_id: int
    title: str
    steps: str
    sort_order: int
    is_active: bool


class AlertProblemTypeBase(BaseModel):
    alert_code: str = Field(min_length=2, max_length=120)
    title: str = Field(min_length=2, max_length=200)
    category: AlertCategory = "other"
    default_severity: AlertSeverity = "warning"
    description: str = Field(default="", max_length=1000)
    is_active: bool = True
    sort_order: int = 0
    options: list[AlertResolutionOptionInput] = Field(default_factory=list)

    @field_validator("alert_code", "title", "description")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()


class AlertProblemTypeCreate(AlertProblemTypeBase):
    pass


class AlertProblemTypeUpdate(AlertProblemTypeBase):
    pass


class AlertProblemTypeRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    alert_code: str
    title: str
    category: AlertCategory
    default_severity: AlertSeverity
    description: str
    is_active: bool
    sort_order: int
    options: list[AlertResolutionOptionRead]
    created_at: datetime
    updated_at: datetime


class SelectedResolutionOption(BaseModel):
    option_id: int | None = None
    title: str


class AlertResolutionCreate(BaseModel):
    alert_fingerprint: str = Field(default="", max_length=255)
    alert_code: str = Field(default="", max_length=120)
    alert_name: str = Field(min_length=1, max_length=200)
    severity: str = Field(default="warning", max_length=32)
    instance: str = Field(default="", max_length=255)
    target_label: str = Field(default="", max_length=255)
    device_id: int | None = Field(default=None, ge=1)
    problem_type_id: int | None = Field(default=None, ge=1)
    selected_option_ids: list[int] = Field(default_factory=list)
    custom_options: list[str] = Field(default_factory=list)
    notes: str = Field(default="", max_length=4000)

    @field_validator("alert_fingerprint", "alert_code", "alert_name", "instance", "target_label", "notes")
    @classmethod
    def strip_fields(cls, value: str) -> str:
        return value.strip()


class AlertResolutionSummary(BaseModel):
    id: int
    resolved_by_name: str
    resolved_at: datetime
    selected_titles: list[str]
    notes: str


class AlertResolutionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    alert_fingerprint: str
    alert_code: str
    alert_name: str
    severity: str
    instance: str
    target_label: str
    device_id: int | None
    problem_type_id: int | None
    selected_options: list[SelectedResolutionOption]
    notes: str
    resolved_by_name: str
    resolved_at: datetime
