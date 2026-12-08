"""SQLAlchemy 2 Async veritabanı motoru (PostgreSQL 16 + opsiyonel SQLite WAL profili)."""

import asyncio
from collections.abc import AsyncIterator

from api.config import get_settings
from sqlalchemy import event
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)


def build_async_engine(database_url: str | None = None) -> AsyncEngine:
    """Verilen URL'ye göre PostgreSQL veya opsiyonel SQLite WAL async motoru kurar."""
    url = database_url or get_settings().database_url
    is_sqlite = url.startswith("sqlite")

    engine_kwargs: dict[str, object] = {"echo": False, "pool_pre_ping": True}
    if not is_sqlite:
        engine_kwargs["pool_size"] = 10
        engine_kwargs["max_overflow"] = 20

    engine = create_async_engine(url, **engine_kwargs)

    if is_sqlite:

        @event.listens_for(engine.sync_engine, "connect")
        def _set_sqlite_pragmas(dbapi_conn, _conn_record) -> None:
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA busy_timeout=5000;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.close()

    return engine


_default_engine: AsyncEngine | None = None
_default_session_factory: async_sessionmaker[AsyncSession] | None = None
_default_loop: asyncio.AbstractEventLoop | None = None


def get_engine() -> AsyncEngine:
    """Paylaşımlı async engine döndürür; event loop değiştiyse güvenli yeniler."""
    global _default_engine, _default_session_factory, _default_loop
    try:
        current_loop: asyncio.AbstractEventLoop | None = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None

    if (
        _default_engine is not None
        and current_loop is not None
        and _default_loop is not current_loop
    ):
        _default_engine = None
        _default_session_factory = None

    if _default_engine is None:
        _default_engine = build_async_engine()
        _default_loop = current_loop
    return _default_engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """Paylaşımlı async session fabrikası döndürür."""
    global _default_session_factory
    engine = get_engine()
    if _default_session_factory is None:
        _default_session_factory = async_sessionmaker(
            bind=engine,
            expire_on_commit=False,
            autoflush=False,
        )
    return _default_session_factory


async def get_db_session() -> AsyncIterator[AsyncSession]:
    """FastAPI Depends için oturum sağlayıcı."""
    factory = get_session_factory()
    async with factory() as session:
        yield session
