"""Sağlık kontrolü uç noktası: Veritabanı ve Antigravity Proxy erişimini doğrular."""

from api.db.engine import get_db_session
from api.providers.antigravity_proxy import AntigravityProxyClient
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health")
async def health_check(session: AsyncSession = Depends(get_db_session)) -> dict[str, object]:
    """DB bağlantısını (`SELECT 1`) ve Proxy erişilebilirliğini kontrol eder."""
    db_ok = False
    dialect_name = session.bind.dialect.name if session.bind else "unknown"
    try:
        await session.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False

    proxy_ok = await AntigravityProxyClient(timeout_sec=5.0).check_health()
    return {
        "status": "ok" if db_ok else "degraded",
        "database": dialect_name,
        "dbConnected": db_ok,
        "proxyReachable": proxy_ok,
    }
