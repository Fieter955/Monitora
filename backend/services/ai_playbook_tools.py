"""Tool proposal HITL dan eksekutor penyimpanan solusi baru ke Katalog Panduan Alert (/alert)."""

from datetime import UTC, datetime, timedelta
import json
from typing import Any, Literal

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from core.exceptions import ConflictError, NotFoundError
from models.ai_rag import AiPendingAction
from models.alert_playbook import AlertProblemType
from models.user import User
from schemas.ai_rag import AiActionDiffItem
from schemas.alert_playbook import (
    AlertProblemTypeCreate,
    AlertProblemTypeUpdate,
    AlertResolutionOptionInput,
)
from services.ai_telemetry_tools import AgentTurnCollector
from services.alert_playbook import (
    create_playbook,
    ensure_default_playbooks,
    update_playbook,
)

_PLAYBOOK_PROPOSAL_TTL_MINUTES = 30


class PlaybookExtraOption(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=2, max_length=240)
    steps: str = Field(default="", max_length=2000)


class ProposeSavePlaybookInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["append_option", "create_playbook"] = Field(
        description=(
            "Gunakan 'append_option' untuk menambahkan opsi solusi baru ke alert_code yang sudah ada, "
            "atau 'create_playbook' untuk membuat panduan alert baru."
        )
    )
    alert_code: str = Field(min_length=2, max_length=120, description="Kode alert (mis. LinkWANPutus).")
    option_title: str = Field(default="", max_length=240, description="Judul opsi penyelesaian utama.")
    option_steps: str = Field(default="", max_length=2000, description="Langkah detail opsi penyelesaian.")
    extra_options: list[PlaybookExtraOption] = Field(
        default_factory=list,
        description="Daftar opsi penyelesaian tambahan opsional.",
    )
    title: str = Field(default="", max_length=200, description="Judul masalah (wajib untuk create_playbook).")
    category: Literal["network", "server", "cctv", "other"] = Field(
        default="other",
        description="Kategori panduan: network, server, cctv, atau other.",
    )
    default_severity: Literal["critical", "warning"] = Field(
        default="warning",
        description="Prioritas bawaan alert: critical atau warning.",
    )
    description: str = Field(default="", max_length=1000, description="Deskripsi singkat masalah.")


def _err_json(
    collector: AgentTurnCollector,
    tool_name: str,
    label: str,
    detail: str,
) -> str:
    collector.add_step(tool_name, label, status="failed", summary=detail)
    return json.dumps({"ok": False, "error": detail}, ensure_ascii=False)


def _queue_playbook_action(
    db: Session,
    user: User,
    session_id: int,
    collector: AgentTurnCollector,
    *,
    action_kind: Literal["create", "update"],
    target_name: str,
    title: str,
    summary_items: list[AiActionDiffItem],
    payload: dict[str, Any],
) -> str:
    action = AiPendingAction(
        session_id=session_id,
        user_id=user.id,
        action_kind=action_kind,
        target_category="playbook",
        target_device_id=None,
        target_name=target_name[:160],
        title=title[:200],
        summary_json=json.dumps(
            {
                "items": [item.model_dump() for item in summary_items],
                "impact_warnings": [],
            },
            ensure_ascii=False,
        ),
        payload_json=json.dumps(payload, ensure_ascii=False),
        status="pending",
        expires_at=datetime.now(UTC) + timedelta(minutes=_PLAYBOOK_PROPOSAL_TTL_MINUTES),
    )
    db.add(action)
    db.flush()
    collector.pending_actions.append(action)
    collector.add_step(
        "propose_save_alert_playbook",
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
            "note": (
                "Proposal panduan alert telah disiapkan sebagai kartu konfirmasi di bawah pesan. "
                "Katalog /alert BELUM berubah sampai Admin menekan Setujui & Simpan."
            ),
        },
        ensure_ascii=False,
    )


def execute_playbook_pending_action(db: Session, payload: dict[str, Any]) -> str:
    """Mengeksekusi proposal simpan/perbarui panduan alert setelah disetujui Admin."""
    mode = payload.get("mode")
    if mode == "create_playbook":
        schema = AlertProblemTypeCreate(**(payload.get("playbook") or {}))
        created = create_playbook(db, schema)
        return f"Panduan alert baru '{created.alert_code}' berhasil ditambahkan ke katalog /alert."

    if mode == "append_option":
        playbook_id = payload.get("playbook_id")
        if not isinstance(playbook_id, int):
            raise ConflictError("ID panduan alert target tidak valid.")
        problem = db.scalar(
            select(AlertProblemType)
            .options(selectinload(AlertProblemType.options))
            .where(AlertProblemType.id == playbook_id)
        )
        if problem is None:
            raise NotFoundError("Panduan alert target sudah tidak ditemukan di katalog.")

        existing_options = [
            AlertResolutionOptionInput(
                id=opt.id,
                title=opt.title,
                steps=opt.steps,
                sort_order=opt.sort_order,
                is_active=opt.is_active,
            )
            for opt in problem.options
        ]
        max_sort = max((opt.sort_order for opt in existing_options), default=0)
        new_items_raw = payload.get("new_options") or []
        new_options: list[AlertResolutionOptionInput] = []
        for idx, raw in enumerate(new_items_raw, start=1):
            new_options.append(
                AlertResolutionOptionInput(
                    id=None,
                    title=str(raw["title"]),
                    steps=str(raw.get("steps", "")),
                    sort_order=max_sort + idx * 10,
                    is_active=True,
                )
            )
        update_payload = AlertProblemTypeUpdate(
            alert_code=problem.alert_code,
            title=problem.title,
            category=problem.category,  # type: ignore[arg-type]
            default_severity=problem.default_severity,  # type: ignore[arg-type]
            description=problem.description,
            is_active=problem.is_active,
            sort_order=problem.sort_order,
            options=[*existing_options, *new_options],
        )
        updated = update_playbook(db, problem.id, update_payload)
        return (
            f"{len(new_options)} opsi penyelesaian baru berhasil ditambahkan ke "
            f"panduan '{updated.alert_code}'."
        )

    raise ConflictError(f"Mode proposal panduan tidak dikenali: {mode}")


def build_playbook_proposal_tools(
    db: Session,
    user: User,
    session_id: int,
    collector: AgentTurnCollector,
) -> list[BaseTool]:
    """Membangun tool proposal HITL untuk membakukan solusi insiden ke Katalog Playbook /alert."""

    def propose_save_alert_playbook(
        mode: Literal["append_option", "create_playbook"],
        alert_code: str,
        option_title: str = "",
        option_steps: str = "",
        extra_options: list[PlaybookExtraOption] | None = None,
        title: str = "",
        category: Literal["network", "server", "cctv", "other"] = "other",
        default_severity: Literal["critical", "warning"] = "warning",
        description: str = "",
    ) -> str:
        tool_name = "propose_save_alert_playbook"
        ensure_default_playbooks(db)
        cleaned_code = alert_code.strip()

        collected_options: list[dict[str, str]] = []
        if option_title.strip():
            collected_options.append(
                {"title": option_title.strip(), "steps": option_steps.strip()}
            )
        for item in extra_options or []:
            raw_title = item.title if isinstance(item, PlaybookExtraOption) else str(item.get("title", ""))
            raw_steps = item.steps if isinstance(item, PlaybookExtraOption) else str(item.get("steps", ""))
            if raw_title.strip():
                collected_options.append({"title": raw_title.strip(), "steps": raw_steps.strip()})

        if not collected_options:
            return _err_json(
                collector,
                tool_name,
                f"Simpan panduan {cleaned_code}",
                "Minimal satu opsi penyelesaian (option_title) wajib diisi.",
            )

        existing = db.scalar(
            select(AlertProblemType)
            .options(selectinload(AlertProblemType.options))
            .where(func.lower(AlertProblemType.alert_code) == cleaned_code.casefold())
        )

        try:
            validated_opts = [
                AlertResolutionOptionInput(title=o["title"], steps=o["steps"])
                for o in collected_options
            ]
        except ValidationError as exc:
            return _err_json(collector, tool_name, f"Simpan panduan {cleaned_code}", str(exc))

        if mode == "append_option":
            if existing is None:
                return _err_json(
                    collector,
                    tool_name,
                    f"Tambah opsi {cleaned_code}",
                    (
                        f"Kode alert '{cleaned_code}' belum ada di katalog. "
                        "Gunakan mode='create_playbook' dan sertakan judul masalah (title)."
                    ),
                )
            items = [
                AiActionDiffItem(
                    field="alert_code",
                    label="Kode Alert",
                    before=existing.alert_code,
                    after=existing.alert_code,
                ),
                AiActionDiffItem(
                    field="options_count",
                    label="Jumlah Opsi",
                    before=str(len(existing.options)),
                    after=str(len(existing.options) + len(validated_opts)),
                ),
            ]
            for idx, opt in enumerate(validated_opts, start=1):
                items.append(
                    AiActionDiffItem(
                        field=f"new_option_{idx}",
                        label=f"Opsi Baru {idx}",
                        after=f"{opt.title}" + (f" — {opt.steps}" if opt.steps else ""),
                    )
                )
            return _queue_playbook_action(
                db,
                user,
                session_id,
                collector,
                action_kind="update",
                target_name=existing.alert_code,
                title=f"Tambah Opsi Panduan: {existing.alert_code}",
                summary_items=items,
                payload={
                    "mode": "append_option",
                    "playbook_id": existing.id,
                    "alert_code": existing.alert_code,
                    "new_options": [
                        {"title": o.title, "steps": o.steps} for o in validated_opts
                    ],
                },
            )

        if existing is not None:
            return _err_json(
                collector,
                tool_name,
                f"Buat panduan {cleaned_code}",
                (
                    f"Kode alert '{existing.alert_code}' sudah terdaftar. "
                    "Gunakan mode='append_option' untuk menambahkan opsi penyelesaian baru."
                ),
            )
        if len(title.strip()) < 2:
            return _err_json(
                collector,
                tool_name,
                f"Buat panduan {cleaned_code}",
                "Judul masalah (title) wajib diisi minimal 2 karakter untuk panduan baru.",
            )
        try:
            schema = AlertProblemTypeCreate(
                alert_code=cleaned_code,
                title=title.strip(),
                category=category,
                default_severity=default_severity,
                description=description.strip(),
                is_active=True,
                sort_order=500,
                options=validated_opts,
            )
        except ValidationError as exc:
            return _err_json(collector, tool_name, f"Buat panduan {cleaned_code}", str(exc))

        items = [
            AiActionDiffItem(field="alert_code", label="Kode Alert", after=schema.alert_code),
            AiActionDiffItem(field="title", label="Judul Masalah", after=schema.title),
            AiActionDiffItem(field="category", label="Kategori", after=schema.category),
            AiActionDiffItem(field="severity", label="Prioritas", after=schema.default_severity),
        ]
        if schema.description:
            items.append(
                AiActionDiffItem(field="description", label="Deskripsi", after=schema.description)
            )
        for idx, opt in enumerate(schema.options, start=1):
            items.append(
                AiActionDiffItem(
                    field=f"option_{idx}",
                    label=f"Opsi {idx}",
                    after=f"{opt.title}" + (f" — {opt.steps}" if opt.steps else ""),
                )
            )
        return _queue_playbook_action(
            db,
            user,
            session_id,
            collector,
            action_kind="create",
            target_name=schema.alert_code,
            title=f"Buat Panduan Alert: {schema.alert_code}",
            summary_items=items,
            payload={
                "mode": "create_playbook",
                "playbook": schema.model_dump(mode="json"),
            },
        )

    return [
        StructuredTool.from_function(
            func=propose_save_alert_playbook,
            name="propose_save_alert_playbook",
            description=(
                "Menyiapkan kartu konfirmasi HITL untuk menambahkan opsi solusi baru ke panduan alert "
                "yang sudah ada (append_option) atau membuat panduan alert baru (create_playbook) di /alert."
            ),
            args_schema=ProposeSavePlaybookInput,
        )
    ]
