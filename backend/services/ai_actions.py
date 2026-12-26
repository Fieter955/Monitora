"""Proposal aksi CRUD Agentic (Human-in-the-Loop) dan eksekutor persetujuan untuk Website/Perangkat."""

import json
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.exceptions import ConflictError, DomainException, NotFoundError
from core.security import decrypt_credentials, encrypt_credentials
from models.ai_rag import AiPendingAction
from models.credential import CredentialKind
from models.device import Device, DeviceKind, NetworkRole
from models.user import User
from schemas.ai_rag import (
    AiActionDecisionResponse,
    AiActionDiffItem,
    AiActionKind,
    AiPendingActionRead,
    AiPendingActionStatus,
    AiTargetCategory,
)
from schemas.credential import CredentialSecret
from schemas.device import (
    DeviceCreate,
    DeviceUpdate,
    DownstreamPortAssignment,
    UplinkMedia,
    UplinkType,
)
from services.ai_incident_memory import execute_incident_postmortem_pending_action
from services.ai_playbook_tools import execute_playbook_pending_action
from services.ai_system_tools import execute_system_settings_pending_action
from services.ai_telemetry_tools import AgentTurnCollector
from services.device import (
    PHYSICAL_KINDS,
    SERVICE_KINDS,
    _ensure_no_active_vms,
    create_device,
    delete_device,
    get_device_or_404,
    normalize_device_exporter_target,
    update_device,
    validate_device_semantics,
    validate_physical_topology_rules,
    validate_references,
)
from services.telemetry import clear_telemetry_cache

_PROPOSAL_TTL_MINUTES = 30
_MASKED_SECRET = "••••••••"

_FIELD_LABELS: dict[str, str] = {
    "name": "Nama",
    "web_name": "Nama Website",
    "web_url": "URL Website",
    "kind": "Jenis",
    "model_name": "Model / Tipe",
    "address": "Alamat IP / Host",
    "room_id": "ID Ruangan/Lantai",
    "parent_device_id": "ID Server Fisik Induk",
    "network_role": "Peran Jaringan",
    "port_count": "Jumlah Port",
    "uplink_type": "Tujuan Uplink",
    "uplink_device_id": "ID Perangkat Uplink",
    "uplink_port_number": "Nomor Port Uplink",
    "uplink_media": "Media Kabel",
    "isp_name": "Nama ISP",
    "wan_if_name": "Interface WAN",
    "prometheus_job": "Metode Pemantauan",
    "prometheus_target": "Target Pemantauan",
    "stream_url": "URL Stream RTSP",
    "credential_profile_id": "ID Profil Kredensial",
    "credential": "Kredensial Baru",
    "asset_tag": "Label Aset",
    "physical_group": "Grup Fisik",
    "physical_position": "Posisi Fisik",
    "notes": "Catatan",
    "is_active": "Status Aktif",
}


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _fmt_val(val: Any) -> str:
    if val is None or val == "":
        return "-"
    if isinstance(val, bool):
        return "Aktif" if val else "Nonaktif"
    return str(val)


def _as_aware_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def to_pending_action_read(
    action: AiPendingAction,
    now: datetime | None = None,
) -> AiPendingActionRead:
    """Mengonversi model ORM AiPendingAction ke skema response yang teredaksi."""
    current = now or _utcnow()
    status_val: AiPendingActionStatus = action.status  # type: ignore[assignment]
    if status_val == "pending" and _as_aware_utc(action.expires_at) < current:
        status_val = "expired"

    try:
        summary_data = json.loads(action.summary_json or "{}")
    except Exception:
        summary_data = {}

    raw_items = summary_data.get("items") or []
    summary_items = [AiActionDiffItem(**item) for item in raw_items if isinstance(item, dict)]
    impact_warnings = [str(w) for w in (summary_data.get("impact_warnings") or [])]

    return AiPendingActionRead(
        id=action.id,
        action_kind=action.action_kind,  # type: ignore[arg-type]
        target_category=action.target_category,  # type: ignore[arg-type]
        target_device_id=action.target_device_id,
        target_name=action.target_name,
        title=action.title,
        summary_items=summary_items,
        impact_warnings=impact_warnings,
        status=status_val,
        result_detail=action.result_detail,
        expires_at=action.expires_at,
        decided_at=action.decided_at,
        created_at=action.created_at,
    )


def _build_encrypted_credential(
    credential_name: str,
    credential_kind: Literal["", "snmp_v2c", "snmp_v3", "rtsp"],
    snmp_community: str,
    username: str,
    password: str,
    auth_protocol: str,
    privacy_protocol: str,
    privacy_password: str,
) -> tuple[CredentialSecret | None, str | None, str]:
    if not credential_kind:
        return None, None, ""
    secret = CredentialSecret(
        name=credential_name.strip() or f"Kredensial {credential_kind.upper()}",
        kind=CredentialKind(credential_kind),
        community=snmp_community.strip() or None,
        username=username.strip() or None,
        password=password or None,
        auth_protocol=auth_protocol.strip() or None,
        privacy_protocol=privacy_protocol.strip() or None,
        privacy_password=privacy_password or None,
    )
    raw = {k: str(v) for k, v in secret.model_dump(mode="json", exclude_none=True).items()}
    return secret, encrypt_credentials(raw), f"{secret.name} ({secret.kind.value}, {_MASKED_SECRET})"


def _create_pending_record(
    db: Session,
    user: User,
    session_id: int,
    collector: AgentTurnCollector,
    *,
    action_kind: AiActionKind,
    target_category: AiTargetCategory,
    target_device_id: int | None,
    target_name: str,
    title: str,
    summary_items: list[AiActionDiffItem],
    impact_warnings: list[str],
    payload: dict[str, Any],
    tool_name: str,
) -> str:
    action = AiPendingAction(
        session_id=session_id,
        user_id=user.id,
        action_kind=action_kind,
        target_category=target_category,
        target_device_id=target_device_id,
        target_name=target_name[:160],
        title=title[:200],
        summary_json=json.dumps(
            {
                "items": [item.model_dump() for item in summary_items],
                "impact_warnings": impact_warnings,
            },
            ensure_ascii=False,
        ),
        payload_json=json.dumps(payload, ensure_ascii=False),
        status="pending",
        expires_at=_utcnow() + timedelta(minutes=_PROPOSAL_TTL_MINUTES),
    )
    db.add(action)
    db.flush()
    collector.pending_actions.append(action)
    collector.add_step(
        tool_name,
        title,
        status="proposed",
        summary="Menunggu persetujuan Admin melalui kartu konfirmasi.",
    )
    return json.dumps(
        {
            "ok": True,
            "status": "pending_confirmation",
            "action_id": action.id,
            "title": title,
            "impact_warnings": impact_warnings,
            "note": (
                "Proposal valid telah dibuat sebagai kartu konfirmasi di bawah pesan. "
                "Data BELUM berubah di database sampai Admin menekan tombol Setujui & Simpan."
            ),
        },
        ensure_ascii=False,
    )


def _dry_run_create(db: Session, schema: DeviceCreate) -> None:
    values = schema.model_dump(mode="json", exclude={"credential"})
    if values["kind"] == DeviceKind.HYPERVISOR.value:
        values["hypervisor_host"] = ""
        values["prometheus_job"] = "none"
        values["prometheus_target"] = "not-monitored"
    elif values["prometheus_job"] == "none":
        values["prometheus_target"] = "not-monitored"
    else:
        raw_target = values["prometheus_target"]
        if (
            values["kind"] in {DeviceKind.LINUX_SERVER.value, DeviceKind.WINDOWS_SERVER.value}
            and raw_target in {"", "not-monitored"}
        ):
            raw_target = values["address"]
        values["prometheus_target"] = normalize_device_exporter_target(
            raw_target, values["kind"], values["prometheus_job"]
        )
    nested = db.begin_nested()
    try:
        validate_references(values, db, is_create=True)
        validate_device_semantics(values)
        validate_physical_topology_rules(values, db, is_create=True)
    finally:
        nested.rollback()


def _dry_run_update(db: Session, device: Device, schema: DeviceUpdate) -> None:
    values = schema.model_dump(
        exclude_unset=True, mode="json", exclude={"credential", "downstream_assignments"}
    )
    moving_to_stock = (
        device.kind in PHYSICAL_KINDS
        and "room_id" in values
        and values["room_id"] is None
        and device.room_id is not None
    )
    nested = db.begin_nested()
    try:
        if moving_to_stock or (
            "kind" in values and values["kind"] != DeviceKind.HYPERVISOR.value
        ):
            _ensure_no_active_vms(device, db)
        validate_references(values, db, device)
        validate_device_semantics(values, device)
        validate_physical_topology_rules(values, db, device, is_create=False)
    finally:
        nested.rollback()


class ProposeCreateWebInput(BaseModel):
    web_name: str = Field(min_length=2, max_length=160, description="Nama layanan website/VM.")
    kind: Literal["linux_server", "windows_server"] = Field(
        default="linux_server",
        description="Jenis OS VM: linux_server atau windows_server.",
    )
    parent_device_id: int = Field(
        ge=1, description="ID Server Fisik induk (hypervisor) tempat VM berjalan."
    )
    address: str = Field(min_length=2, max_length=255, description="Alamat IP VM.")
    web_url: str = Field(default="", description="URL web opsional (http/https).")
    notes: str = Field(default="", description="Catatan opsional.")
    is_active: bool = Field(default=True, description="Status pemantauan aktif.")


class ProposeUpdateWebInput(BaseModel):
    device_id: int = Field(ge=1, description="ID Website/VM yang akan diubah.")
    web_name: str | None = Field(default=None, min_length=2, max_length=160)
    kind: Literal["linux_server", "windows_server"] | None = None
    parent_device_id: int | None = Field(default=None, ge=1)
    address: str | None = Field(default=None, min_length=2, max_length=255)
    web_url: str | None = None
    notes: str | None = None
    is_active: bool | None = None


class ProposeCreateDeviceInput(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    kind: Literal[
        "hypervisor", "router", "switch", "access_point", "hub", "cctv", "other"
    ]
    model_name: str = Field(default="", max_length=160)
    address: str = Field(default="", max_length=255)
    room_id: int | None = Field(
        default=None,
        description="ID ruangan/lantai pemasangan. Kosongkan (None) untuk disimpan sebagai Stok.",
    )
    network_role: NetworkRole = Field(default=NetworkRole.ACCESS)
    port_count: int | None = Field(default=None, ge=1, le=512)
    uplink_type: UplinkType = ""
    uplink_device_id: int | None = Field(default=None, ge=1)
    uplink_port_number: int | None = Field(default=None, ge=1, le=512)
    uplink_media: UplinkMedia = "lan"
    isp_name: str = Field(default="", max_length=160)
    wan_if_name: str = Field(default="", max_length=160)
    prometheus_job: Literal["none", "icmp", "snmp", "node", "windows", "blackbox"] = "none"
    prometheus_target: str = Field(default="not-monitored", max_length=255)
    stream_url: str = Field(default="", max_length=2000)
    asset_tag: str | None = Field(default=None, max_length=80)
    notes: str = Field(default="", max_length=2000)
    is_active: bool = True
    credential_profile_id: int | None = Field(default=None, ge=1)
    credential_kind: Literal["", "snmp_v2c", "snmp_v3", "rtsp"] = ""
    credential_name: str = ""
    snmp_community: str = ""
    username: str = ""
    password: str = ""
    auth_protocol: str = ""
    privacy_protocol: str = ""
    privacy_password: str = ""


class ProposeUpdateDeviceInput(BaseModel):
    device_id: int = Field(ge=1)
    name: str | None = Field(default=None, min_length=2, max_length=160)
    kind: (
        Literal["hypervisor", "router", "switch", "access_point", "hub", "cctv", "other"] | None
    ) = None
    model_name: str | None = None
    address: str | None = None
    room_id: int | None = None
    move_to_stock: bool = False
    network_role: NetworkRole | None = None
    port_count: int | None = Field(default=None, ge=1, le=512)
    uplink_type: UplinkType | None = None
    uplink_device_id: int | None = Field(default=None, ge=1)
    uplink_port_number: int | None = Field(default=None, ge=1, le=512)
    uplink_media: UplinkMedia | None = None
    isp_name: str | None = None
    wan_if_name: str | None = None
    prometheus_job: Literal["none", "icmp", "snmp", "node", "windows", "blackbox"] | None = None
    prometheus_target: str | None = None
    stream_url: str | None = None
    asset_tag: str | None = None
    notes: str | None = None
    is_active: bool | None = None
    credential_profile_id: int | None = None
    credential_kind: Literal["", "snmp_v2c", "snmp_v3", "rtsp"] = ""
    credential_name: str = ""
    snmp_community: str = ""
    username: str = ""
    password: str = ""
    auth_protocol: str = ""
    privacy_protocol: str = ""
    privacy_password: str = ""
    downstream_assignments: list[DownstreamPortAssignment] | None = None


class ProposeDeleteInput(BaseModel):
    device_id: int = Field(ge=1, description="ID Website/VM atau Perangkat yang akan dihapus.")
    reason: str = Field(default="", description="Alasan penghapusan opsional.")


def _err_json(
    collector: AgentTurnCollector,
    tool_name: str,
    label: str,
    detail: str,
) -> str:
    collector.add_step(tool_name, label, status="failed", summary=detail)
    return json.dumps({"ok": False, "error": detail}, ensure_ascii=False)


def build_action_proposal_tools(
    db: Session,
    user: User,
    session_id: int,
    collector: AgentTurnCollector,
) -> list[BaseTool]:
    """Membangun tool proposal CRUD Website/VM dan Perangkat yang membutuhkan persetujuan Admin."""

    def propose_create_web_service(
        web_name: str,
        parent_device_id: int,
        address: str,
        kind: Literal["linux_server", "windows_server"] = "linux_server",
        web_url: str = "",
        notes: str = "",
        is_active: bool = True,
    ) -> str:
        tool_name = "propose_create_web_service"
        title = f"Tambah Website: {web_name.strip()}"
        try:
            schema = DeviceCreate(
                name=web_name.strip(),
                web_name=web_name.strip(),
                web_url=web_url.strip(),
                kind=DeviceKind(kind),
                parent_device_id=parent_device_id,
                address=address.strip(),
                prometheus_job="node" if kind == "linux_server" else "windows",
                prometheus_target=address.strip(),
                notes=notes.strip(),
                is_active=is_active,
            )
            _dry_run_create(db, schema)
        except (ValidationError, DomainException) as exc:
            msg = exc.detail if isinstance(exc, DomainException) else str(exc)
            return _err_json(collector, tool_name, title, msg)

        payload_data = schema.model_dump(mode="json", exclude={"credential"})
        items = [
            AiActionDiffItem(field="web_name", label=_FIELD_LABELS["web_name"], after=schema.web_name),
            AiActionDiffItem(field="kind", label=_FIELD_LABELS["kind"], after=kind),
            AiActionDiffItem(field="address", label=_FIELD_LABELS["address"], after=schema.address),
            AiActionDiffItem(
                field="parent_device_id",
                label=_FIELD_LABELS["parent_device_id"],
                after=str(parent_device_id),
            ),
            AiActionDiffItem(
                field="is_active",
                label=_FIELD_LABELS["is_active"],
                after=_fmt_val(schema.is_active),
            ),
        ]
        if schema.web_url:
            items.append(
                AiActionDiffItem(field="web_url", label=_FIELD_LABELS["web_url"], after=schema.web_url)
            )
        if schema.notes:
            items.append(
                AiActionDiffItem(field="notes", label=_FIELD_LABELS["notes"], after=schema.notes)
            )
        return _create_pending_record(
            db,
            user,
            session_id,
            collector,
            action_kind="create",
            target_category="web",
            target_device_id=None,
            target_name=schema.web_name or schema.name,
            title=title,
            summary_items=items,
            impact_warnings=[],
            payload={"device": payload_data},
            tool_name=tool_name,
        )

    def propose_update_web_service(
        device_id: int,
        web_name: str | None = None,
        kind: Literal["linux_server", "windows_server"] | None = None,
        parent_device_id: int | None = None,
        address: str | None = None,
        web_url: str | None = None,
        notes: str | None = None,
        is_active: bool | None = None,
    ) -> str:
        tool_name = "propose_update_web_service"
        try:
            current = get_device_or_404(device_id, db)
            if current.kind not in SERVICE_KINDS:
                return _err_json(
                    collector,
                    tool_name,
                    f"Ubah Website #{device_id}",
                    "Perangkat tersebut bukan layanan Website/VM. Gunakan propose_update_device.",
                )
            patch: dict[str, Any] = {}
            if web_name is not None:
                patch["web_name"] = web_name.strip()
                patch["name"] = web_name.strip()
            if kind is not None:
                patch["kind"] = DeviceKind(kind)
                patch["prometheus_job"] = "node" if kind == "linux_server" else "windows"
            if parent_device_id is not None:
                patch["parent_device_id"] = parent_device_id
            if address is not None:
                patch["address"] = address.strip()
            if web_url is not None:
                patch["web_url"] = web_url.strip()
            if notes is not None:
                patch["notes"] = notes.strip()
            if is_active is not None:
                patch["is_active"] = is_active
            if not patch:
                return _err_json(
                    collector, tool_name, f"Ubah Website {current.web_name or current.name}",
                    "Tidak ada field perubahan yang dikirim.",
                )
            schema = DeviceUpdate(**patch)
            _dry_run_update(db, current, schema)
        except (ValidationError, DomainException) as exc:
            msg = exc.detail if isinstance(exc, DomainException) else str(exc)
            return _err_json(collector, tool_name, f"Ubah Website #{device_id}", msg)

        dumped = schema.model_dump(exclude_unset=True, mode="json", exclude={"credential"})
        items = [
            AiActionDiffItem(
                field=k,
                label=_FIELD_LABELS.get(k, k),
                before=_fmt_val(getattr(current, k, None)),
                after=_fmt_val(v),
            )
            for k, v in dumped.items()
            if k != "prometheus_job" or kind is not None
        ]
        target_label = current.web_name or current.name
        return _create_pending_record(
            db,
            user,
            session_id,
            collector,
            action_kind="update",
            target_category="web",
            target_device_id=current.id,
            target_name=target_label,
            title=f"Ubah Website: {target_label}",
            summary_items=items,
            impact_warnings=[],
            payload={"device": dumped},
            tool_name=tool_name,
        )

    def propose_create_device(**kwargs: Any) -> str:
        tool_name = "propose_create_device"
        inp = ProposeCreateDeviceInput(**kwargs)
        title = f"Tambah Perangkat: {inp.name.strip()}"
        try:
            cred_secret, enc_cred, cred_label = _build_encrypted_credential(
                inp.credential_name,
                inp.credential_kind,
                inp.snmp_community,
                inp.username,
                inp.password,
                inp.auth_protocol,
                inp.privacy_protocol,
                inp.privacy_password,
            )
            target_val = inp.prometheus_target.strip()
            if inp.prometheus_job != "none" and target_val in {"", "not-monitored"}:
                target_val = inp.address.strip() or "not-monitored"
            schema = DeviceCreate(
                name=inp.name.strip(),
                kind=DeviceKind(inp.kind),
                model_name=inp.model_name.strip(),
                address=inp.address.strip(),
                room_id=inp.room_id,
                network_role=inp.network_role,
                port_count=inp.port_count,
                uplink_type=inp.uplink_type,
                uplink_device_id=inp.uplink_device_id,
                uplink_port_number=inp.uplink_port_number,
                uplink_media=inp.uplink_media,
                isp_name=inp.isp_name.strip(),
                wan_if_name=inp.wan_if_name.strip(),
                prometheus_job=inp.prometheus_job,
                prometheus_target=target_val,
                stream_url=inp.stream_url.strip(),
                asset_tag=inp.asset_tag,
                notes=inp.notes.strip(),
                is_active=inp.is_active if inp.room_id is not None else False,
                credential_profile_id=inp.credential_profile_id,
                credential=cred_secret,
            )
            _dry_run_create(db, schema)
        except (ValidationError, DomainException) as exc:
            msg = exc.detail if isinstance(exc, DomainException) else str(exc)
            return _err_json(collector, tool_name, title, msg)

        payload_data = schema.model_dump(mode="json", exclude={"credential"})
        items: list[AiActionDiffItem] = []
        for field_key in (
            "name",
            "kind",
            "model_name",
            "address",
            "room_id",
            "port_count",
            "uplink_type",
            "uplink_device_id",
            "uplink_port_number",
            "uplink_media",
            "isp_name",
            "prometheus_job",
            "stream_url",
            "asset_tag",
            "credential_profile_id",
            "is_active",
        ):
            val = payload_data.get(field_key)
            if val not in (None, ""):
                items.append(
                    AiActionDiffItem(
                        field=field_key,
                        label=_FIELD_LABELS.get(field_key, field_key),
                        after=_fmt_val(val),
                    )
                )
        if cred_label:
            items.append(
                AiActionDiffItem(
                    field="credential",
                    label=_FIELD_LABELS["credential"],
                    after=cred_label,
                )
            )
        stored_payload: dict[str, Any] = {"device": payload_data}
        if enc_cred:
            stored_payload["encrypted_credential"] = enc_cred
        return _create_pending_record(
            db,
            user,
            session_id,
            collector,
            action_kind="create",
            target_category="device",
            target_device_id=None,
            target_name=schema.name,
            title=title,
            summary_items=items,
            impact_warnings=[],
            payload=stored_payload,
            tool_name=tool_name,
        )

    def propose_update_device(**kwargs: Any) -> str:
        tool_name = "propose_update_device"
        inp = ProposeUpdateDeviceInput(**kwargs)
        try:
            current = get_device_or_404(inp.device_id, db)
            cred_secret, enc_cred, cred_label = _build_encrypted_credential(
                inp.credential_name,
                inp.credential_kind,
                inp.snmp_community,
                inp.username,
                inp.password,
                inp.auth_protocol,
                inp.privacy_protocol,
                inp.privacy_password,
            )
            patch: dict[str, Any] = {}
            for key in (
                "name",
                "model_name",
                "address",
                "network_role",
                "port_count",
                "uplink_type",
                "uplink_device_id",
                "uplink_port_number",
                "uplink_media",
                "isp_name",
                "wan_if_name",
                "prometheus_job",
                "prometheus_target",
                "stream_url",
                "asset_tag",
                "notes",
                "is_active",
                "credential_profile_id",
            ):
                val = getattr(inp, key)
                if val is not None:
                    patch[key] = val
            if inp.kind is not None:
                patch["kind"] = DeviceKind(inp.kind)
            if inp.move_to_stock:
                patch["room_id"] = None
            elif inp.room_id is not None:
                patch["room_id"] = inp.room_id
            if inp.downstream_assignments is not None:
                patch["downstream_assignments"] = inp.downstream_assignments
            if cred_secret is not None:
                patch["credential"] = cred_secret

            if not patch:
                return _err_json(
                    collector,
                    tool_name,
                    f"Ubah Perangkat {current.name}",
                    "Tidak ada perubahan yang dikirim.",
                )
            schema = DeviceUpdate(**patch)
            _dry_run_update(db, current, schema)
        except (ValidationError, DomainException) as exc:
            msg = exc.detail if isinstance(exc, DomainException) else str(exc)
            return _err_json(collector, tool_name, f"Ubah Perangkat #{inp.device_id}", msg)

        dumped = schema.model_dump(exclude_unset=True, mode="json", exclude={"credential"})
        items: list[AiActionDiffItem] = [
            AiActionDiffItem(
                field=k,
                label=_FIELD_LABELS.get(k, k),
                before=_fmt_val(getattr(current, k, None)),
                after=_fmt_val(v),
            )
            for k, v in dumped.items()
            if k != "downstream_assignments"
        ]
        if cred_label:
            items.append(
                AiActionDiffItem(
                    field="credential",
                    label=_FIELD_LABELS["credential"],
                    after=cred_label,
                )
            )
        if inp.downstream_assignments is not None:
            items.append(
                AiActionDiffItem(
                    field="downstream_assignments",
                    label="Pemetaan Port Hilir",
                    after=f"{len(inp.downstream_assignments)} penyesuaian port",
                )
            )
        stored_payload: dict[str, Any] = {"device": dumped}
        if enc_cred:
            stored_payload["encrypted_credential"] = enc_cred
        return _create_pending_record(
            db,
            user,
            session_id,
            collector,
            action_kind="update",
            target_category="device",
            target_device_id=current.id,
            target_name=current.name,
            title=f"Ubah Perangkat: {current.name}",
            summary_items=items,
            impact_warnings=[],
            payload=stored_payload,
            tool_name=tool_name,
        )

    def propose_delete_device_or_web(device_id: int, reason: str = "") -> str:
        tool_name = "propose_delete_device_or_web"
        try:
            current = get_device_or_404(device_id, db)
            _ensure_no_active_vms(current, db)
        except DomainException as exc:
            return _err_json(collector, tool_name, f"Hapus #{device_id}", exc.detail)

        is_web = current.kind in SERVICE_KINDS
        target_label = (current.web_name or current.name) if is_web else current.name
        category: AiTargetCategory = "web" if is_web else "device"

        children = list(
            db.scalars(
                select(Device).where(
                    Device.uplink_device_id == current.id,
                    Device.archived_at.is_(None),
                )
            )
        )
        warnings: list[str] = []
        if children:
            names = ", ".join(c.name for c in children[:5])
            extra = f" (+{len(children) - 5} lainnya)" if len(children) > 5 else ""
            warnings.append(
                f"{len(children)} perangkat hilir ({names}{extra}) akan terlepas koneksi uplink-nya."
            )

        items = [
            AiActionDiffItem(field="name", label="Target", before=target_label, after="DIHAPUS"),
            AiActionDiffItem(field="kind", label="Jenis", before=current.kind),
            AiActionDiffItem(field="address", label="Alamat IP", before=current.address or "-"),
        ]
        if reason.strip():
            items.append(AiActionDiffItem(field="reason", label="Alasan", after=reason.strip()))

        return _create_pending_record(
            db,
            user,
            session_id,
            collector,
            action_kind="delete",
            target_category=category,
            target_device_id=current.id,
            target_name=target_label,
            title=f"Hapus {'Website' if is_web else 'Perangkat'}: {target_label}",
            summary_items=items,
            impact_warnings=warnings,
            payload={"device_id": current.id, "reason": reason.strip()},
            tool_name=tool_name,
        )

    return [
        StructuredTool.from_function(
            func=propose_create_web_service,
            name="propose_create_web_service",
            description="Menyiapkan kartu konfirmasi Tambah Website/VM (linux_server/windows_server) pada Server Fisik induk.",
            args_schema=ProposeCreateWebInput,
        ),
        StructuredTool.from_function(
            func=propose_update_web_service,
            name="propose_update_web_service",
            description="Menyiapkan kartu konfirmasi Ubah Website/VM beserta perbandingan Sebelum -> Sesudah.",
            args_schema=ProposeUpdateWebInput,
        ),
        StructuredTool.from_function(
            func=propose_create_device,
            name="propose_create_device",
            description="Menyiapkan kartu konfirmasi Tambah Perangkat fisik/jaringan (ke Stok atau Ruangan/Lantai) lengkap dengan uplink & kredensial.",
            args_schema=ProposeCreateDeviceInput,
        ),
        StructuredTool.from_function(
            func=propose_update_device,
            name="propose_update_device",
            description="Menyiapkan kartu konfirmasi Ubah Perangkat fisik/jaringan (pindah ruang/stok, uplink/port, pemantauan, kredensial).",
            args_schema=ProposeUpdateDeviceInput,
        ),
        StructuredTool.from_function(
            func=propose_delete_device_or_web,
            name="propose_delete_device_or_web",
            description="Menyiapkan kartu konfirmasi Hapus Website/VM atau Perangkat lengkap dengan peringatan dampak perangkat hilir.",
            args_schema=ProposeDeleteInput,
        ),
    ]


def _get_owned_action(db: Session, user: User, action_id: int) -> AiPendingAction:
    action = db.execute(
        select(AiPendingAction).where(
            AiPendingAction.id == action_id,
            AiPendingAction.user_id == user.id,
        )
    ).scalar_one_or_none()
    if action is None:
        raise NotFoundError("Proposal aksi AI tidak ditemukan.")
    return action


def confirm_pending_action(
    db: Session,
    user: User,
    action_id: int,
) -> AiActionDecisionResponse:
    """Mengeksekusi proposal CRUD setelah Admin menekan tombol Setujui & Simpan."""
    action = _get_owned_action(db, user, action_id)
    now = _utcnow()
    if action.status != "pending":
        raise ConflictError(f"Aksi ini sudah diproses dengan status '{action.status}'.")
    if _as_aware_utc(action.expires_at) < now:
        action.status = "expired"
        action.decided_at = now
        action.result_detail = "Proposal kedaluwarsa (melebihi 30 menit)."
        db.commit()
        raise ConflictError("Proposal aksi sudah kedaluwarsa. Minta AI membuat ulang.")

    payload = json.loads(action.payload_json or "{}")
    entity: AiTargetCategory = action.target_category  # type: ignore[assignment]
    operation: AiActionKind = action.action_kind  # type: ignore[assignment]
    result_device_id = action.target_device_id
    cred_secret: CredentialSecret | None = None
    if payload.get("encrypted_credential"):
        raw_cred = decrypt_credentials(payload["encrypted_credential"])
        cred_secret = CredentialSecret(**raw_cred)

    try:
        if entity == "playbook":
            detail = execute_playbook_pending_action(db, payload)
        elif entity == "incident":
            detail = execute_incident_postmortem_pending_action(db, user, payload)
        elif entity == "system_settings":
            detail = execute_system_settings_pending_action(db, user, payload)
        elif operation == "create":
            dev_payload = dict(payload.get("device") or {})
            if cred_secret is not None:
                dev_payload["credential"] = cred_secret
            created = create_device(DeviceCreate(**dev_payload), db)
            result_device_id = created.id
            detail = f"Berhasil menambahkan {created.web_name or created.name} (ID #{created.id})."
        elif operation == "update":
            if action.target_device_id is None:
                raise ConflictError("ID perangkat target tidak valid.")
            dev_payload = dict(payload.get("device") or {})
            if cred_secret is not None:
                dev_payload["credential"] = cred_secret
            updated = update_device(action.target_device_id, DeviceUpdate(**dev_payload), db)
            result_device_id = updated.id
            detail = f"Berhasil memperbarui {updated.web_name or updated.name}."
        else:
            if action.target_device_id is None:
                raise ConflictError("ID perangkat target tidak valid.")
            delete_device(action.target_device_id, db)
            detail = f"Berhasil menghapus {action.target_name}."
    except (DomainException, ValidationError) as exc:
        db.rollback()
        err_msg = exc.detail if isinstance(exc, DomainException) else str(exc)
        action = _get_owned_action(db, user, action_id)
        action.status = "failed"
        action.decided_at = _utcnow()
        action.result_detail = err_msg[:500]
        db.commit()
        db.refresh(action)
        return AiActionDecisionResponse(
            action=to_pending_action_read(action),
            mutated=False,
            entity=entity,
            operation=operation,
            device_id=result_device_id,
        )

    if entity not in {"playbook", "incident", "system_settings"}:
        clear_telemetry_cache()
    action = _get_owned_action(db, user, action_id)
    action.status = "approved"
    action.decided_at = _utcnow()
    action.result_detail = detail
    db.commit()
    db.refresh(action)
    return AiActionDecisionResponse(
        action=to_pending_action_read(action),
        mutated=True,
        entity=entity,
        operation=operation,
        device_id=result_device_id,
    )


def cancel_pending_action(
    db: Session,
    user: User,
    action_id: int,
) -> AiActionDecisionResponse:
    """Membatalkan proposal aksi CRUD tanpa mengubah database perangkat."""
    action = _get_owned_action(db, user, action_id)
    now = _utcnow()
    if action.status != "pending":
        raise ConflictError(f"Aksi ini sudah diproses dengan status '{action.status}'.")
    action.status = "cancelled"
    action.decided_at = now
    action.result_detail = "Dibatalkan oleh Admin."
    db.commit()
    db.refresh(action)
    return AiActionDecisionResponse(
        action=to_pending_action_read(action),
        mutated=False,
        entity=action.target_category,  # type: ignore[arg-type]
        operation=action.action_kind,  # type: ignore[arg-type]
        device_id=action.target_device_id,
    )
