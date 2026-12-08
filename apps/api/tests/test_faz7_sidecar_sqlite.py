"""Tauri 2 masaüstü kabuğu ve SQLite WAL sidecar profili doğrulama testleri (T30)."""

import json
import tomllib
from pathlib import Path

import pytest
from api.db.engine import build_async_engine
from api.db.models import Base, CommandAuditLog, Project
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker

EXPECTED_TABLES = {
    "projects",
    "project_snapshots",
    "assets",
    "chat_messages",
    "system_logs",
    "function_trace_logs",
    "command_audit_logs",
    "ai_request_logs",
    "error_logs",
}


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


@pytest.mark.asyncio
async def test_sqlite_wal_sidecar_pragmas_schema_and_crud(tmp_path: Path) -> None:
    """SQLite WAL profilinin pragmaları, 9 tablo şemasını ve CRUD/audit akışını doğrular."""
    sidecar_db = tmp_path / "sidecar.db"
    engine = build_async_engine(f"sqlite+aiosqlite:///{sidecar_db.as_posix()}")

    try:
        async with engine.begin() as conn:
            journal_mode = (await conn.execute(text("PRAGMA journal_mode;"))).scalar_one()
            foreign_keys = (await conn.execute(text("PRAGMA foreign_keys;"))).scalar_one()

            assert str(journal_mode).lower() == "wal"
            assert int(foreign_keys) == 1

            await conn.run_sync(Base.metadata.create_all)

            table_rows = (
                (
                    await conn.execute(
                        text(
                            "SELECT name FROM sqlite_master "
                            "WHERE type='table' AND name NOT LIKE 'sqlite_%';"
                        )
                    )
                )
                .scalars()
                .all()
            )
            assert set(table_rows) == EXPECTED_TABLES
            assert len(Base.metadata.tables) == 9

        session_factory = async_sessionmaker(
            bind=engine,
            expire_on_commit=False,
            autoflush=False,
        )

        async with session_factory() as session:
            project = Project(
                name="Sidecar Masaüstü Projesi",
                mode="free",
                width=1440,
                height=900,
                scene_json={"version": 1, "layers": [{"id": "l1", "type": "text"}]},
            )
            session.add(project)
            await session.flush()

            audit = CommandAuditLog(
                project_id=project.id,
                correlation_id="cid-sidecar-wal-1",
                actor="user",
                command_id="text.create",
                params_json={"text": "Merhaba WAL", "fontSize": 48},
                scene_hash_before="hash-0",
                scene_hash_after="hash-1",
                duration_ms=3.5,
            )
            session.add(audit)
            await session.commit()
            created_project_id = project.id

        async with session_factory() as session:
            loaded_project = (
                await session.execute(select(Project).where(Project.id == created_project_id))
            ).scalar_one()
            loaded_audit = (
                await session.execute(
                    select(CommandAuditLog).where(CommandAuditLog.project_id == created_project_id)
                )
            ).scalar_one()

            assert loaded_project.name == "Sidecar Masaüstü Projesi"
            assert loaded_project.width == 1440
            assert loaded_project.scene_json["layers"][0]["id"] == "l1"
            assert loaded_audit.command_id == "text.create"
            assert loaded_audit.correlation_id == "cid-sidecar-wal-1"
            assert loaded_audit.params_json["text"] == "Merhaba WAL"
    finally:
        await engine.dispose()


def test_tauri_desktop_and_sidecar_config_integrity() -> None:
    """apps/desktop/src-tauri yapılandırması mevcutsa Tauri 2 ve sidecar sözleşmelerini doğrular."""
    tauri_dir = _repo_root() / "apps" / "desktop" / "src-tauri"
    tauri_conf_path = tauri_dir / "tauri.conf.json"
    cargo_toml_path = tauri_dir / "Cargo.toml"
    main_rs_path = tauri_dir / "src" / "main.rs"

    if tauri_conf_path.exists():
        conf = json.loads(tauri_conf_path.read_text(encoding="utf-8"))
        assert conf.get("productName") == "OtoResim"
        assert conf.get("identifier") == "com.otoresim.studio"

        build_cfg = conf.get("build", {})
        assert build_cfg.get("devUrl") == "http://127.0.0.1:5175"
        assert isinstance(build_cfg.get("frontendDist"), str)
        assert len(build_cfg["frontendDist"].strip()) > 0

        windows = conf.get("app", {}).get("windows", [])
        assert len(windows) >= 1
        assert windows[0].get("width") == 1440
        assert windows[0].get("height") == 900

    if cargo_toml_path.exists():
        cargo_data = tomllib.loads(cargo_toml_path.read_text(encoding="utf-8"))
        assert "package" in cargo_data
        deps = cargo_data.get("dependencies", {})
        assert "tauri" in deps
        tauri_dep = deps["tauri"]
        if isinstance(tauri_dep, str):
            assert tauri_dep.startswith("2")
        elif isinstance(tauri_dep, dict):
            assert str(tauri_dep.get("version", "")).startswith("2")

    if main_rs_path.exists():
        main_rs = main_rs_path.read_text(encoding="utf-8")
        assert "8010" in main_rs
        assert "sidecar_health" in main_rs or "ORESIM_DATABASE_URL" in main_rs
