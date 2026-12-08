"""İzole oturumlu log yazıcı: ana işlem rollback olsa bile log ve hata kayıtları DB'ye işlenir."""

import logging
from typing import Any

from api.core.security import redact_secrets, sanitize_payload_for_log
from api.db.engine import get_session_factory
from api.db.models import (
    AIRequestLog,
    CommandAuditLog,
    ErrorLog,
    FunctionTraceLog,
    SystemLog,
)
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

logger = logging.getLogger("otoresim.log_repository")


class LogRepository:
    """5'li gözlemlenebilirlik tabloları için izole async yazıcı ve okuyucu."""

    def __init__(self, session_factory: async_sessionmaker[AsyncSession] | None = None) -> None:
        self._session_factory = session_factory or get_session_factory()

    async def write_system_log(
        self,
        *,
        correlation_id: str,
        event_code: str,
        message: str,
        level: str = "INFO",
        source: str = "api",
        extra: dict[str, Any] | None = None,
    ) -> None:
        try:
            async with self._session_factory() as session:
                session.add(
                    SystemLog(
                        correlation_id=correlation_id,
                        level=level.upper(),
                        source=source,
                        event_code=event_code,
                        message=redact_secrets(message),
                        extra_json=sanitize_payload_for_log(extra or {}),
                    )
                )
                await session.commit()
        except Exception as exc:  # pragma: no cover - ikincil log koruma ağı
            logger.warning("SystemLog yazilamadi: %s", exc)

    async def write_function_trace(
        self,
        *,
        correlation_id: str,
        module: str,
        function_name: str,
        masked_args: dict[str, Any],
        local_vars_snapshot: dict[str, Any] | None = None,
        return_summary: str = "",
        duration_ms: float = 0.0,
        status: str = "OK",
    ) -> None:
        try:
            async with self._session_factory() as session:
                session.add(
                    FunctionTraceLog(
                        correlation_id=correlation_id,
                        module=module,
                        function_name=function_name,
                        masked_args_json=sanitize_payload_for_log(masked_args),
                        local_vars_snapshot_json=sanitize_payload_for_log(
                            local_vars_snapshot or {}
                        ),
                        return_summary=redact_secrets(return_summary)[:500],
                        duration_ms=round(duration_ms, 3),
                        status=status,
                    )
                )
                await session.commit()
        except Exception as exc:  # pragma: no cover
            logger.warning("FunctionTraceLog yazilamadi: %s", exc)

    async def write_command_audit(
        self,
        *,
        project_id: str | None,
        correlation_id: str,
        actor: str,
        command_id: str,
        params: dict[str, Any],
        scene_hash_before: str = "",
        scene_hash_after: str = "",
        duration_ms: float = 0.0,
    ) -> None:
        try:
            async with self._session_factory() as session:
                session.add(
                    CommandAuditLog(
                        project_id=project_id,
                        correlation_id=correlation_id,
                        actor=actor,
                        command_id=command_id,
                        params_json=sanitize_payload_for_log(params),
                        scene_hash_before=scene_hash_before,
                        scene_hash_after=scene_hash_after,
                        duration_ms=round(duration_ms, 3),
                    )
                )
                await session.commit()
        except Exception as exc:  # pragma: no cover
            logger.warning("CommandAuditLog yazilamadi: %s", exc)

    async def write_ai_request(
        self,
        *,
        correlation_id: str,
        provider: str,
        model_name: str,
        task_type: str,
        prompt_summary: str,
        latency_ms: float,
        http_status: int,
        retry_count: int = 0,
        success: bool = True,
    ) -> None:
        try:
            async with self._session_factory() as session:
                session.add(
                    AIRequestLog(
                        correlation_id=correlation_id,
                        provider=provider,
                        model_name=model_name,
                        task_type=task_type,
                        prompt_summary=redact_secrets(prompt_summary)[:400],
                        latency_ms=round(latency_ms, 3),
                        http_status=http_status,
                        retry_count=retry_count,
                        success=success,
                    )
                )
                await session.commit()
        except Exception as exc:  # pragma: no cover
            logger.warning("AIRequestLog yazilamadi: %s", exc)

    async def write_error_log(
        self,
        *,
        correlation_id: str,
        source: str,
        error_type: str,
        message: str,
        stack_trace: str = "",
        context_vars: dict[str, Any] | None = None,
        recovery_action: str = "",
    ) -> str:
        async with self._session_factory() as session:
            entry = ErrorLog(
                correlation_id=correlation_id,
                source=source,
                error_type=error_type,
                message=redact_secrets(message),
                stack_trace=redact_secrets(stack_trace)[:4000],
                context_vars_json=sanitize_payload_for_log(context_vars or {}),
                recovery_action=redact_secrets(recovery_action),
                resolved=False,
            )
            session.add(entry)
            await session.commit()
            return entry.id

    async def list_recent(self, limit: int = 30) -> dict[str, list[dict[str, Any]]]:
        """Teşhis ekranı için son sistem, trace ve hata kayıtlarını döndürür."""
        safe_limit = max(1, min(limit, 100))
        async with self._session_factory() as session:
            sys_rows = (
                (
                    await session.execute(
                        select(SystemLog).order_by(desc(SystemLog.timestamp_utc)).limit(safe_limit)
                    )
                )
                .scalars()
                .all()
            )
            trace_rows = (
                (
                    await session.execute(
                        select(FunctionTraceLog)
                        .order_by(desc(FunctionTraceLog.created_at))
                        .limit(safe_limit)
                    )
                )
                .scalars()
                .all()
            )
            err_rows = (
                (
                    await session.execute(
                        select(ErrorLog).order_by(desc(ErrorLog.created_at)).limit(safe_limit)
                    )
                )
                .scalars()
                .all()
            )

        return {
            "systemLogs": [
                {
                    "id": r.id,
                    "correlationId": r.correlation_id,
                    "level": r.level,
                    "source": r.source,
                    "eventCode": r.event_code,
                    "message": r.message,
                }
                for r in sys_rows
            ],
            "functionTraces": [
                {
                    "id": r.id,
                    "correlationId": r.correlation_id,
                    "module": r.module,
                    "functionName": r.function_name,
                    "durationMs": r.duration_ms,
                    "status": r.status,
                }
                for r in trace_rows
            ],
            "errorLogs": [
                {
                    "id": r.id,
                    "correlationId": r.correlation_id,
                    "source": r.source,
                    "errorType": r.error_type,
                    "message": r.message,
                    "recoveryAction": r.recovery_action,
                }
                for r in err_rows
            ],
        }
