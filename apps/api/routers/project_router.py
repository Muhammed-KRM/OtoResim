"""OtoResim Proje, Snapshot, Asset ve Komut Audit REST uç noktaları."""

import re
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from api.config import get_settings
from api.core.exceptions import OtoResimError
from api.core.observability import get_correlation_id, trace_call
from api.core.security import validate_image_mime
from api.db.engine import get_db_session
from api.db.log_repository import LogRepository
from api.db.models import Asset, Project, ProjectSnapshot, utcnow
from api.infra.storage import AssetStorage, LocalDiskStorage
from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter(prefix="/api/projects", tags=["projects"])

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]")


def get_asset_storage() -> AssetStorage:
    """Asset depolama adaptörü bağımlılığı (testlerde override edilebilir)."""
    return LocalDiskStorage()


def get_log_repository() -> LogRepository:
    """LogRepository bağımlılığı (testlerde override edilebilir)."""
    return LogRepository()


def _sanitize_filename(filename: str | None) -> str:
    base = Path(filename or "asset.bin").name
    cleaned = _SAFE_FILENAME_RE.sub("_", base).lstrip(".")
    return cleaned[:120] or "asset.bin"


def _build_default_scene(
    project_id: str,
    name: str,
    mode: str,
    width: int,
    height: int,
) -> dict[str, Any]:
    return {
        "id": project_id,
        "name": name,
        "mode": mode,
        "width": width,
        "height": height,
        "version": 1,
        "backgroundHex": "#111318",
        "layers": [],
    }


class ProjectCreate(BaseModel):
    """Yeni proje oluşturma yükü."""

    name: str = Field(..., min_length=1, max_length=200)
    mode: str = Field(default="free", pattern="^(free|thumbnail|character|logo)$")
    width: int = Field(default=1920, ge=64, le=8192)
    height: int = Field(default=1080, ge=64, le=8192)
    scene_json: dict[str, Any] | None = None


class ProjectUpdate(BaseModel):
    """Mevcut proje güncelleme yükü."""

    name: str | None = Field(default=None, min_length=1, max_length=200)
    mode: str | None = Field(default=None, pattern="^(free|thumbnail|character|logo)$")
    width: int | None = Field(default=None, ge=64, le=8192)
    height: int | None = Field(default=None, ge=64, le=8192)
    scene_json: dict[str, Any] | None = None


class ProjectSummary(BaseModel):
    """Proje listesi özeti."""

    id: str
    name: str
    mode: str
    width: int
    height: int
    snapshot_count: int
    created_at: datetime
    updated_at: datetime


class ProjectDetail(ProjectSummary):
    """Tekil proje detayı (sahne JSON dahil)."""

    scene_json: dict[str, Any]


class SnapshotCreate(BaseModel):
    """Yeni snapshot oluşturma yükü."""

    label: str = Field(default="auto", min_length=1, max_length=200)
    scene_json: dict[str, Any] | None = None


class SnapshotResponse(BaseModel):
    """Proje snapshot çıktısı."""

    id: str
    project_id: str
    version: int
    label: str
    scene_json: dict[str, Any]
    created_at: datetime


class AssetResponse(BaseModel):
    """Yüklenen medya varlığı yanıtı."""

    id: str
    project_id: str
    storage_key: str
    mime_type: str
    sha256: str
    size_bytes: int
    url: str
    created_at: datetime


class CommandAuditCreate(BaseModel):
    """İstemci/ajan komut audit kaydı isteği."""

    actor: str = Field(default="user", min_length=1, max_length=32)
    command_id: str = Field(..., min_length=1, max_length=64)
    params: dict[str, Any] = Field(default_factory=dict)
    scene_hash_before: str = Field(default="", max_length=64)
    scene_hash_after: str = Field(default="", max_length=64)
    duration_ms: float = Field(default=0.0, ge=0.0)


@trace_call()
async def _create_project_record(
    session: AsyncSession,
    *,
    project_id: str,
    name: str,
    mode: str,
    width: int,
    height: int,
    scene_json: dict[str, Any],
) -> Project:
    project = Project(
        id=project_id,
        name=name,
        mode=mode,
        width=width,
        height=height,
        scene_json=scene_json,
    )
    session.add(project)
    await session.commit()
    await session.refresh(project)
    return project


@trace_call()
async def _create_snapshot_record(
    session: AsyncSession,
    *,
    project_id: str,
    label: str,
    scene_json: dict[str, Any],
) -> ProjectSnapshot:
    max_version_stmt = select(func.coalesce(func.max(ProjectSnapshot.version), 0)).where(
        ProjectSnapshot.project_id == project_id
    )
    max_version = int((await session.execute(max_version_stmt)).scalar_one())
    snapshot = ProjectSnapshot(
        project_id=project_id,
        version=max_version + 1,
        label=label,
        scene_json=scene_json,
    )
    session.add(snapshot)
    await session.commit()
    await session.refresh(snapshot)
    return snapshot


@trace_call()
async def _create_asset_record(
    session: AsyncSession,
    *,
    asset_id: str,
    project_id: str,
    storage_key: str,
    mime_type: str,
    sha256: str,
    size_bytes: int,
) -> Asset:
    asset = Asset(
        id=asset_id,
        project_id=project_id,
        storage_key=storage_key,
        mime_type=mime_type,
        sha256=sha256,
        size_bytes=size_bytes,
    )
    session.add(asset)
    await session.commit()
    await session.refresh(asset)
    return asset


async def _get_project_or_404(session: AsyncSession, project_id: str) -> Project:
    project = await session.get(Project, project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Proje bulunamadi: {project_id}",
        )
    return project


@router.get("", response_model=list[ProjectSummary])
async def list_projects(
    session: AsyncSession = Depends(get_db_session),
) -> list[ProjectSummary]:
    """Projeleri `updated_at` azalan sırada listeler."""
    stmt = (
        select(
            Project,
            func.count(ProjectSnapshot.id).label("snapshot_count"),
        )
        .outerjoin(ProjectSnapshot, ProjectSnapshot.project_id == Project.id)
        .group_by(Project.id)
        .order_by(desc(Project.updated_at), desc(Project.created_at))
    )
    rows = (await session.execute(stmt)).all()
    return [
        ProjectSummary(
            id=project.id,
            name=project.name,
            mode=project.mode,
            width=project.width,
            height=project.height,
            snapshot_count=int(snapshot_count),
            created_at=project.created_at,
            updated_at=project.updated_at,
        )
        for project, snapshot_count in rows
    ]


@router.post("", response_model=ProjectDetail, status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreate,
    session: AsyncSession = Depends(get_db_session),
) -> ProjectDetail:
    """Yeni proje oluşturur ve varsayılan sahne JSON'ını üretir."""
    project_id = str(uuid4())
    scene_json = (
        payload.scene_json
        if payload.scene_json is not None
        else _build_default_scene(
            project_id,
            payload.name,
            payload.mode,
            payload.width,
            payload.height,
        )
    )
    project = await _create_project_record(
        session,
        project_id=project_id,
        name=payload.name,
        mode=payload.mode,
        width=payload.width,
        height=payload.height,
        scene_json=scene_json,
    )
    return ProjectDetail(
        id=project.id,
        name=project.name,
        mode=project.mode,
        width=project.width,
        height=project.height,
        snapshot_count=0,
        scene_json=project.scene_json,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


@router.get("/{project_id}", response_model=ProjectDetail)
async def get_project(
    project_id: str,
    session: AsyncSession = Depends(get_db_session),
) -> ProjectDetail:
    """Tekil projeyi sahne JSON'ı ve snapshot sayısıyla döndürür."""
    project = await _get_project_or_404(session, project_id)
    count_stmt = select(func.count(ProjectSnapshot.id)).where(
        ProjectSnapshot.project_id == project_id
    )
    snapshot_count = int((await session.execute(count_stmt)).scalar_one())
    return ProjectDetail(
        id=project.id,
        name=project.name,
        mode=project.mode,
        width=project.width,
        height=project.height,
        snapshot_count=snapshot_count,
        scene_json=project.scene_json,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


@router.put("/{project_id}", response_model=ProjectDetail)
async def update_project(
    project_id: str,
    payload: ProjectUpdate,
    session: AsyncSession = Depends(get_db_session),
) -> ProjectDetail:
    """Proje meta verilerini ve sahne JSON'ını günceller."""
    project = await _get_project_or_404(session, project_id)
    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(project, field, value)
    project.updated_at = utcnow()
    await session.commit()
    await session.refresh(project)

    count_stmt = select(func.count(ProjectSnapshot.id)).where(
        ProjectSnapshot.project_id == project_id
    )
    snapshot_count = int((await session.execute(count_stmt)).scalar_one())
    return ProjectDetail(
        id=project.id,
        name=project.name,
        mode=project.mode,
        width=project.width,
        height=project.height,
        snapshot_count=snapshot_count,
        scene_json=project.scene_json,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


@router.delete("/{project_id}")
async def delete_project(
    project_id: str,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, Any]:
    """Projeyi ve ilişkili kayıtları siler."""
    project = await _get_project_or_404(session, project_id)
    await session.delete(project)
    await session.commit()
    return {"id": project_id, "deleted": True}


@router.post(
    "/{project_id}/snapshots",
    response_model=SnapshotResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_snapshot(
    project_id: str,
    payload: SnapshotCreate,
    session: AsyncSession = Depends(get_db_session),
) -> SnapshotResponse:
    """Otomatik artan sürüm numarasıyla proje snapshot'ı oluşturur."""
    project = await _get_project_or_404(session, project_id)
    scene_json = payload.scene_json if payload.scene_json is not None else project.scene_json
    snapshot = await _create_snapshot_record(
        session,
        project_id=project_id,
        label=payload.label,
        scene_json=scene_json,
    )
    return SnapshotResponse(
        id=snapshot.id,
        project_id=snapshot.project_id,
        version=snapshot.version,
        label=snapshot.label,
        scene_json=snapshot.scene_json,
        created_at=snapshot.created_at,
    )


@router.get("/{project_id}/snapshots", response_model=list[SnapshotResponse])
async def list_snapshots(
    project_id: str,
    session: AsyncSession = Depends(get_db_session),
) -> list[SnapshotResponse]:
    """Proje snapshot'larını `version` azalan sırada döndürür."""
    await _get_project_or_404(session, project_id)
    stmt = (
        select(ProjectSnapshot)
        .where(ProjectSnapshot.project_id == project_id)
        .order_by(desc(ProjectSnapshot.version))
    )
    rows = (await session.execute(stmt)).scalars().all()
    return [
        SnapshotResponse(
            id=row.id,
            project_id=row.project_id,
            version=row.version,
            label=row.label,
            scene_json=row.scene_json,
            created_at=row.created_at,
        )
        for row in rows
    ]


@router.post(
    "/{project_id}/assets",
    response_model=AssetResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_project_asset(
    project_id: str,
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_db_session),
    storage: AssetStorage = Depends(get_asset_storage),
) -> AssetResponse:
    """Görsel varlığı MIME ve boyut kontrolünden geçirip diske ve DB'ye kaydeder."""
    await _get_project_or_404(session, project_id)
    mime_type = validate_image_mime(file.content_type or "")

    raw_bytes = await file.read()
    settings = get_settings()
    max_upload_mb = getattr(settings, "max_upload_mb", None)
    max_bytes = (
        int(max_upload_mb) * 1024 * 1024 if max_upload_mb is not None else settings.max_upload_bytes
    )
    if len(raw_bytes) > max_bytes:
        raise OtoResimError(
            "Yuklenen dosya maksimum boyut sinirini asiyor.",
            code="PAYLOAD_TOO_LARGE",
            recovery_action="Daha kucuk boyutlu bir gorsel secin.",
            status_code=413,
        )

    asset_id = str(uuid4())
    safe_name = _sanitize_filename(file.filename)
    relative_key = f"projects/{project_id}/{asset_id}_{safe_name}"
    storage_key, sha256, size_bytes = await storage.save_bytes(relative_key, raw_bytes)

    asset = await _create_asset_record(
        session,
        asset_id=asset_id,
        project_id=project_id,
        storage_key=storage_key,
        mime_type=mime_type,
        sha256=sha256,
        size_bytes=size_bytes,
    )
    return AssetResponse(
        id=asset.id,
        project_id=asset.project_id,
        storage_key=asset.storage_key,
        mime_type=asset.mime_type,
        sha256=asset.sha256,
        size_bytes=asset.size_bytes,
        url=f"/api/projects/{project_id}/assets/{asset.id}",
        created_at=asset.created_at,
    )


@router.get("/{project_id}/assets/{asset_id}")
async def get_project_asset(
    project_id: str,
    asset_id: str,
    session: AsyncSession = Depends(get_db_session),
    storage: AssetStorage = Depends(get_asset_storage),
) -> Response:
    """Kayıtlı proje görselini özgün MIME türüyle döndürür."""
    stmt = select(Asset).where(Asset.id == asset_id, Asset.project_id == project_id)
    asset = (await session.execute(stmt)).scalar_one_or_none()
    if asset is None or not await storage.exists(asset.storage_key):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Asset bulunamadi: {asset_id}",
        )
    data = await storage.read_bytes(asset.storage_key)
    return Response(content=data, media_type=asset.mime_type)


@router.post("/{project_id}/commands/audit", status_code=status.HTTP_201_CREATED)
async def record_command_audit(
    project_id: str,
    payload: CommandAuditCreate,
    session: AsyncSession = Depends(get_db_session),
    log_repo: LogRepository = Depends(get_log_repository),
) -> dict[str, str]:
    """Çalıştırılan sahne komutunu `command_audit_logs` tablosuna kaydeder."""
    await _get_project_or_404(session, project_id)
    cid = get_correlation_id()
    await log_repo.write_command_audit(
        project_id=project_id,
        correlation_id=cid,
        actor=payload.actor,
        command_id=payload.command_id,
        params=payload.params,
        scene_hash_before=payload.scene_hash_before,
        scene_hash_after=payload.scene_hash_after,
        duration_ms=payload.duration_ms,
    )
    return {"status": "recorded", "projectId": project_id, "correlationId": cid}
