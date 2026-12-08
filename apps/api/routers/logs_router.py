"""Frontend hata raporlama ve canlı 5'li DB teşhis uç noktaları."""

from typing import Any

from api.core.observability import get_correlation_id
from api.db.log_repository import LogRepository
from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/logs", tags=["logs"])


class ClientErrorReport(BaseModel):
    """Frontend JS/WASM hata bildirimi şeması."""

    error_type: str = Field(..., min_length=1, max_length=128)
    message: str = Field(..., min_length=1, max_length=2000)
    stack_trace: str = Field(default="", max_length=8000)
    context_vars: dict[str, Any] = Field(default_factory=dict)
    recovery_action: str = Field(default="Sayfayi yenileyin veya son snapshot'a donun.")


@router.post("/client-error")
async def report_client_error(payload: ClientErrorReport) -> dict[str, str]:
    """Ön yüz hatalarını maskeleyerek `error_logs` tablosuna kalıcı kaydeder."""
    cid = get_correlation_id()
    repo = LogRepository()
    log_id = await repo.write_error_log(
        correlation_id=cid,
        source="frontend",
        error_type=payload.error_type,
        message=payload.message,
        stack_trace=payload.stack_trace,
        context_vars=payload.context_vars,
        recovery_action=payload.recovery_action,
    )
    return {"id": log_id, "correlationId": cid, "status": "recorded"}


@router.get("/recent")
async def get_recent_logs(limit: int = Query(default=25, ge=1, le=100)) -> dict[str, Any]:
    """Son sistem, fonksiyon trace ve hata kayıtlarını döndürür."""
    repo = LogRepository()
    return await repo.list_recent(limit=limit)
