"""OtoResim backend test fikstürleri (izole SQLite bellek DB + FastAPI override)."""

from collections.abc import AsyncIterator

import pytest
from api.db.engine import build_async_engine
from api.db.models import Base
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker


@pytest.fixture
async def db_session_factory(tmp_path) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    """Her test için izole geçici SQLite WAL veritabanı ve 9 tablolu oturum fabrikası sağlar."""
    db_file = tmp_path / "test_otoresim.db"
    engine = build_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    try:
        yield factory
    finally:
        await engine.dispose()
