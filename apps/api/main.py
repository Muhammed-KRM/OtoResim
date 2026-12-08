"""OtoResim FastAPI uygulama giriş noktası."""

import traceback

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from api.config import get_settings
from api.core.exceptions import OtoResimError
from api.core.observability import correlation_id_ctx, get_correlation_id
from api.db.log_repository import LogRepository
from api.routers.agent_router import router as agent_router
from api.routers.character_router import router as character_router
from api.routers.design_theory_router import router as design_theory_router
from api.routers.health_router import router as health_router
from api.routers.logs_router import router as logs_router
from api.routers.project_router import router as project_router
from api.routers.vision_router import router as vision_router


def create_app() -> FastAPI:
    """CORS, Correlation-ID ve global hata yakalayıcılı FastAPI uygulamasını kurar."""
    settings = get_settings()
    app = FastAPI(title="OtoResim API", version="0.1.0")

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def correlation_middleware(request: Request, call_next):
        incoming_cid = request.headers.get("X-Correlation-ID", "").strip()
        token = correlation_id_ctx.set(incoming_cid or get_correlation_id())
        try:
            response = await call_next(request)
            response.headers["X-Correlation-ID"] = correlation_id_ctx.get()
            return response
        finally:
            correlation_id_ctx.reset(token)

    @app.exception_handler(OtoResimError)
    async def handle_domain_error(_request: Request, exc: OtoResimError) -> JSONResponse:
        cid = get_correlation_id()
        await LogRepository().write_error_log(
            correlation_id=cid,
            source="backend",
            error_type=exc.code,
            message=exc.message,
            context_vars={"status_code": exc.status_code},
            recovery_action=exc.recovery_action,
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": exc.code,
                "message": exc.message,
                "recoveryAction": exc.recovery_action,
                "correlationId": cid,
            },
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        cid = get_correlation_id()
        await LogRepository().write_error_log(
            correlation_id=cid,
            source="backend",
            error_type=type(exc).__name__,
            message=str(exc),
            stack_trace=traceback.format_exc(),
            recovery_action="Beklenmeyen hata DB loguna kaydedildi.",
        )
        return JSONResponse(
            status_code=500,
            content={
                "error": "INTERNAL_ERROR",
                "message": "Beklenmeyen bir sunucu hatasi olustu.",
                "correlationId": cid,
            },
        )

    app.include_router(health_router)
    app.include_router(logs_router)
    app.include_router(project_router)
    app.include_router(agent_router)
    app.include_router(vision_router)
    app.include_router(design_theory_router)
    app.include_router(character_router)
    return app


app = create_app()
