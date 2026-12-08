"""Correlation-ID bağlamı ve otomatik fonksiyon/değişken/hata izleme dekoratörü."""

import contextvars
import functools
import inspect
import time
import traceback
from collections.abc import Callable
from typing import Any
from uuid import uuid4

from api.core.security import summarize_large_values
from api.db.log_repository import LogRepository

correlation_id_ctx: contextvars.ContextVar[str] = contextvars.ContextVar(
    "otoresim_correlation_id",
    default="",
)


def get_correlation_id() -> str:
    """Aktif korelasyon kimliğini döndürür; yoksa yeni üretir."""
    cid = correlation_id_ctx.get()
    if not cid:
        cid = str(uuid4())
        correlation_id_ctx.set(cid)
    return cid


def trace_call(
    repo_factory: Callable[[], LogRepository] | None = None,
) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Async fonksiyonların maskeli argümanlarını, süresini ve hatalarını DB'ye kaydeder."""

    def decorator(func: Callable[..., Any]) -> Callable[..., Any]:
        sig = inspect.signature(func)

        @functools.wraps(func)
        async def async_wrapper(*args: Any, **kwargs: Any) -> Any:
            cid = get_correlation_id()
            repo = repo_factory() if repo_factory else LogRepository()
            start = time.perf_counter()
            bound = sig.bind_partial(*args, **kwargs)
            raw_args = {
                k: v
                for k, v in bound.arguments.items()
                if k not in ("self", "cls", "db", "session")
            }

            try:
                result = await func(*args, **kwargs)
                elapsed_ms = (time.perf_counter() - start) * 1000.0
                await repo.write_function_trace(
                    correlation_id=cid,
                    module=func.__module__,
                    function_name=func.__qualname__,
                    masked_args=raw_args,
                    return_summary=str(summarize_large_values(result)),
                    duration_ms=elapsed_ms,
                    status="OK",
                )
                return result
            except Exception as exc:
                elapsed_ms = (time.perf_counter() - start) * 1000.0
                await repo.write_function_trace(
                    correlation_id=cid,
                    module=func.__module__,
                    function_name=func.__qualname__,
                    masked_args=raw_args,
                    return_summary=f"EXC:{type(exc).__name__}",
                    duration_ms=elapsed_ms,
                    status="FAIL",
                )
                await repo.write_error_log(
                    correlation_id=cid,
                    source="backend",
                    error_type=type(exc).__name__,
                    message=str(exc),
                    stack_trace=traceback.format_exc(),
                    context_vars=raw_args,
                    recovery_action=getattr(exc, "recovery_action", "Log kaydini inceleyin."),
                )
                raise

        return async_wrapper

    return decorator
