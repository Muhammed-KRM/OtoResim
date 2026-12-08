"""Proje CRUD, snapshot sürümleme, asset yükleme ve komut audit uç noktası testleri (T10)."""

import pytest
from api.config import get_settings
from api.db.engine import get_db_session
from api.db.log_repository import LogRepository
from api.db.models import CommandAuditLog, FunctionTraceLog
from api.infra.storage import LocalDiskStorage
from api.main import create_app
from api.routers.project_router import get_asset_storage, get_log_repository
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select


def _build_test_app(db_session_factory, tmp_path, monkeypatch):
    app = create_app()
    storage = LocalDiskStorage(base_dir=tmp_path / "assets")
    log_repo = LogRepository(session_factory=db_session_factory)

    async def override_db():
        async with db_session_factory() as session:
            yield session

    app.dependency_overrides[get_db_session] = override_db
    app.dependency_overrides[get_asset_storage] = lambda: storage
    app.dependency_overrides[get_log_repository] = lambda: log_repo
    monkeypatch.setattr("api.core.observability.LogRepository", lambda: log_repo)
    monkeypatch.setattr("api.main.LogRepository", lambda: log_repo)
    return app


@pytest.mark.asyncio
async def test_project_crud_and_not_found(db_session_factory, tmp_path, monkeypatch) -> None:
    app = _build_test_app(db_session_factory, tmp_path, monkeypatch)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        missing_get = await ac.get("/api/projects/nonexistent-id")
        assert missing_get.status_code == 404

        missing_put = await ac.put("/api/projects/nonexistent-id", json={"name": "Yeni"})
        assert missing_put.status_code == 404

        missing_del = await ac.delete("/api/projects/nonexistent-id")
        assert missing_del.status_code == 404

        create_first = await ac.post(
            "/api/projects",
            json={"name": "Ilk Proje", "mode": "thumbnail", "width": 1920, "height": 1080},
        )
        assert create_first.status_code == 201
        first_data = create_first.json()
        assert first_data["name"] == "Ilk Proje"
        assert first_data["mode"] == "thumbnail"
        assert first_data["scene_json"]["layers"] == []
        assert first_data["snapshot_count"] == 0

        create_second = await ac.post("/api/projects", json={"name": "Ikinci Proje"})
        assert create_second.status_code == 201
        second_id = create_second.json()["id"]

        # Ilk projeyi guncelleyince updated_at azalan sirada en uste cikmali
        update_first = await ac.put(
            f"/api/projects/{first_data['id']}",
            json={
                "name": "Guncel Proje",
                "scene_json": {"id": first_data["id"], "layers": [{"id": "l1"}], "version": 2},
            },
        )
        assert update_first.status_code == 200
        assert update_first.json()["name"] == "Guncel Proje"
        assert update_first.json()["scene_json"]["version"] == 2

        listed = await ac.get("/api/projects")
        assert listed.status_code == 200
        items = listed.json()
        assert len(items) == 2
        assert items[0]["id"] == first_data["id"]
        assert items[1]["id"] == second_id

        fetched = await ac.get(f"/api/projects/{first_data['id']}")
        assert fetched.status_code == 200
        assert fetched.json()["snapshot_count"] == 0
        assert fetched.json()["scene_json"]["layers"] == [{"id": "l1"}]

        deleted = await ac.delete(f"/api/projects/{second_id}")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True

        after_delete = await ac.get(f"/api/projects/{second_id}")
        assert after_delete.status_code == 404


@pytest.mark.asyncio
async def test_project_snapshots_increment_and_order(
    db_session_factory, tmp_path, monkeypatch
) -> None:
    app = _build_test_app(db_session_factory, tmp_path, monkeypatch)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        proj_resp = await ac.post("/api/projects", json={"name": "Snapshot Projesi"})
        project_id = proj_resp.json()["id"]

        snap1 = await ac.post(
            f"/api/projects/{project_id}/snapshots",
            json={"label": "ilk-hal"},
        )
        assert snap1.status_code == 201
        assert snap1.json()["version"] == 1
        assert snap1.json()["label"] == "ilk-hal"

        snap2 = await ac.post(
            f"/api/projects/{project_id}/snapshots",
            json={"label": "ikinci-hal", "scene_json": {"version": 2, "layers": [{"id": "t1"}]}},
        )
        assert snap2.status_code == 201
        assert snap2.json()["version"] == 2

        snaps_list = await ac.get(f"/api/projects/{project_id}/snapshots")
        assert snaps_list.status_code == 200
        versions = [item["version"] for item in snaps_list.json()]
        assert versions == [2, 1]

        proj_detail = await ac.get(f"/api/projects/{project_id}")
        assert proj_detail.status_code == 200
        assert proj_detail.json()["snapshot_count"] == 2


@pytest.mark.asyncio
async def test_project_assets_upload_validation_and_fetch(
    db_session_factory, tmp_path, monkeypatch
) -> None:
    app = _build_test_app(db_session_factory, tmp_path, monkeypatch)
    sample_png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRFAKEPNGDATA"

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        proj_resp = await ac.post("/api/projects", json={"name": "Asset Projesi"})
        project_id = proj_resp.json()["id"]

        upload_ok = await ac.post(
            f"/api/projects/{project_id}/assets",
            files={"file": ("katman.png", sample_png, "image/png")},
        )
        assert upload_ok.status_code == 201
        asset_json = upload_ok.json()
        assert asset_json["mime_type"] == "image/png"
        assert asset_json["size_bytes"] == len(sample_png)
        assert asset_json["url"] == f"/api/projects/{project_id}/assets/{asset_json['id']}"

        fetch_asset = await ac.get(asset_json["url"])
        assert fetch_asset.status_code == 200
        assert fetch_asset.headers["content-type"].startswith("image/png")
        assert fetch_asset.content == sample_png

        upload_bad_mime = await ac.post(
            f"/api/projects/{project_id}/assets",
            files={"file": ("not.txt", b"merhaba", "text/plain")},
        )
        assert upload_bad_mime.status_code in (400, 415)

        monkeypatch.setattr(get_settings(), "max_upload_bytes", 8)
        upload_too_big = await ac.post(
            f"/api/projects/{project_id}/assets",
            files={"file": ("buyuk.png", sample_png, "image/png")},
        )
        assert upload_too_big.status_code == 413


@pytest.mark.asyncio
async def test_project_command_audit_persists(db_session_factory, tmp_path, monkeypatch) -> None:
    app = _build_test_app(db_session_factory, tmp_path, monkeypatch)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        proj_resp = await ac.post("/api/projects", json={"name": "Audit Projesi"})
        project_id = proj_resp.json()["id"]

        audit_resp = await ac.post(
            f"/api/projects/{project_id}/commands/audit",
            headers={"X-Correlation-ID": "cid-audit-42"},
            json={
                "actor": "user",
                "command_id": "text.warp_edge",
                "params": {"layerId": "txt-1", "preset": "arc", "bend": 25},
                "scene_hash_before": "hash-before",
                "scene_hash_after": "hash-after",
                "duration_ms": 4.2,
            },
        )
        assert audit_resp.status_code == 201
        assert audit_resp.json()["correlationId"] == "cid-audit-42"

    async with db_session_factory() as session:
        audits = (await session.execute(select(CommandAuditLog))).scalars().all()
        traces = (await session.execute(select(FunctionTraceLog))).scalars().all()
        assert len(audits) == 1
        assert audits[0].project_id == project_id
        assert audits[0].command_id == "text.warp_edge"
        assert audits[0].correlation_id == "cid-audit-42"
        assert len(traces) >= 1
