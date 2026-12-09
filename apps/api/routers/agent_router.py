"""OtoResim AI Tasarim Yonetmeni, Visual QA REST ve WebSocket oturum uc noktalari."""

import asyncio
import contextlib
import logging
from typing import Any

from api.agent.orchestrator import DesignDirectorOrchestrator
from api.agent.visual_qa import VisualQAService
from api.core.observability import get_correlation_id
from api.core.security import redact_secrets
from api.db.engine import get_db_session
from api.db.log_repository import LogRepository
from api.db.models import ChatMessage, Project
from api.providers.antigravity_proxy import AntigravityProxyClient
from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger("otoresim.agent_router")

router = APIRouter(tags=["agent"])


def get_log_repository() -> LogRepository:
    """LogRepository bagimliligi (testlerde override edilebilir)."""
    return LogRepository()


def get_proxy_client(
    log_repo: LogRepository = Depends(get_log_repository),
) -> AntigravityProxyClient:
    """AntigravityProxyClient bagimliligi (testlerde override edilebilir)."""
    return AntigravityProxyClient(log_repo=log_repo)


def get_orchestrator(
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
    log_repo: LogRepository = Depends(get_log_repository),
) -> DesignDirectorOrchestrator:
    """DesignDirectorOrchestrator bagimliligi."""
    return DesignDirectorOrchestrator(proxy_client=proxy_client, log_repo=log_repo)


def get_visual_qa_service(
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
    log_repo: LogRepository = Depends(get_log_repository),
) -> VisualQAService:
    """VisualQAService bagimliligi."""
    return VisualQAService(proxy_client=proxy_client, log_repo=log_repo)


class AgentChatRequest(BaseModel):
    """Tasarim yonetmeni sohbet istegi semasi."""

    projectId: str = Field(..., min_length=1, max_length=128)
    message: str = Field(..., min_length=1, max_length=8000)
    history: list[dict[str, str]] = Field(default_factory=list)
    sceneJson: dict[str, Any] | None = None
    snapshotBase64: str | None = None
    deepThink: bool = False
    modelOverrides: dict[str, str] | None = None


class AgentChatResponse(BaseModel):
    """Tasarim yonetmeni sohbet yaniti semasi."""

    reply: str
    ghostPatch: dict[str, Any] | None = None
    clarificationOptions: list[dict[str, str]] = Field(default_factory=list)
    executedVerification: bool = False
    modelUsed: str
    correlationId: str


class VisualQARequest(BaseModel):
    """Crop-and-Zoom gorsel QA istegi semasi."""

    projectId: str = Field(..., min_length=1, max_length=128)
    question: str = Field(..., min_length=1, max_length=4000)
    globalPngB64: str = Field(..., min_length=1)
    cropPngB64: str = Field(..., min_length=1)
    regionLayersJson: list[dict[str, Any]] | dict[str, Any] = Field(default_factory=list)
    deepThink: bool = False


class VisualQAResponse(BaseModel):
    """Crop-and-Zoom gorsel QA yanit semasi."""

    answer: str
    suggestedPatch: dict[str, Any] | None = None
    modelUsed: str
    correlationId: str


async def _load_project_safely(session: AsyncSession | None, project_id: str) -> Project | None:
    if session is None:
        return None
    try:
        return await session.get(Project, project_id)
    except (SQLAlchemyError, OSError) as exc:
        logger.warning("Proje DB'den okunamadi (%s): %s", project_id, exc)
        with contextlib.suppress(Exception):
            await session.rollback()
        return None


async def _persist_chat_turn(
    session: AsyncSession | None,
    *,
    project_id: str,
    user_message: str,
    assistant_reply: str,
    ghost_patch: dict[str, Any] | None,
) -> None:
    if session is None:
        return
    try:
        session.add(
            ChatMessage(
                project_id=project_id,
                role="user",
                content=redact_secrets(user_message),
                ghost_patch_json=None,
                status="sent",
            )
        )
        session.add(
            ChatMessage(
                project_id=project_id,
                role="assistant",
                content=redact_secrets(assistant_reply),
                ghost_patch_json=ghost_patch,
                status="pending" if ghost_patch is not None else "sent",
            )
        )
        await session.commit()
    except (SQLAlchemyError, OSError) as exc:
        logger.warning("ChatMessage DB'ye yazilamadi (%s): %s", project_id, exc)
        with contextlib.suppress(Exception):
            await session.rollback()


@router.post("/api/agent/chat", response_model=AgentChatResponse)
async def agent_chat(
    payload: AgentChatRequest,
    session: AsyncSession | None = Depends(get_db_session),
    orchestrator: DesignDirectorOrchestrator = Depends(get_orchestrator),
) -> AgentChatResponse:
    """Kullanici mesajini 3 vitesli orkestrator ile isler, varsa DB'ye kaydeder."""
    project = await _load_project_safely(session, payload.projectId)
    effective_scene = (
        payload.sceneJson
        if payload.sceneJson is not None
        else (project.scene_json if project is not None else None)
    )

    result = await orchestrator.run_turn(
        project_id=payload.projectId,
        message=payload.message,
        history=payload.history,
        scene_json=effective_scene,
        snapshot_base64=payload.snapshotBase64,
        deep_think=payload.deepThink,
        model_overrides=payload.modelOverrides,
    )

    if project is not None:
        await _persist_chat_turn(
            session,
            project_id=project.id,
            user_message=payload.message,
            assistant_reply=result["reply"],
            ghost_patch=result.get("ghostPatch"),
        )

    return AgentChatResponse(
        reply=result["reply"],
        ghostPatch=result.get("ghostPatch"),
        clarificationOptions=result.get("clarificationOptions", []),
        executedVerification=bool(result.get("executedVerification", False)),
        modelUsed=result["modelUsed"],
        correlationId=result["correlationId"],
    )


@router.post("/api/agent/qa", response_model=VisualQAResponse)
async def agent_visual_qa(
    payload: VisualQARequest,
    qa_service: VisualQAService = Depends(get_visual_qa_service),
) -> VisualQAResponse:
    """Global + kirpilmis bolge goruntusu uzerinden gorsel kalite analizi calistirir."""
    result = await qa_service.analyze_region(
        project_id=payload.projectId,
        question=payload.question,
        global_png_b64=payload.globalPngB64,
        crop_png_b64=payload.cropPngB64,
        region_layers=payload.regionLayersJson,
        deep_think=payload.deepThink,
    )
    return VisualQAResponse(
        answer=result["answer"],
        suggestedPatch=result.get("suggestedPatch"),
        modelUsed=result["modelUsed"],
        correlationId=result["correlationId"],
    )


@router.websocket("/ws/session/{project_id}")
async def agent_ws_session(
    websocket: WebSocket,
    project_id: str,
    orchestrator: DesignDirectorOrchestrator = Depends(get_orchestrator),
) -> None:
    """Canli tasarim oturumu WebSocket kanali (chat, snapshot_response, ping)."""
    await websocket.accept()
    loop = asyncio.get_running_loop()
    pending_snapshot_fut: asyncio.Future[str | None] | None = None
    active_tasks: set[asyncio.Task[None]] = set()

    async def ws_send(payload: dict[str, Any]) -> str | None:
        nonlocal pending_snapshot_fut
        await websocket.send_json(payload)
        if payload.get("type") == "request_snapshot":
            fut: asyncio.Future[str | None] = loop.create_future()
            pending_snapshot_fut = fut
            try:
                return await asyncio.wait_for(fut, timeout=2.0)
            except TimeoutError:
                return None
            finally:
                if pending_snapshot_fut is fut:
                    pending_snapshot_fut = None
        return None

    async def _run_chat_task(msg_data: dict[str, Any]) -> None:
        cid = get_correlation_id()
        raw_history = msg_data.get("history")
        clean_history: list[dict[str, str]] | None = None
        if isinstance(raw_history, list):
            clean_history = [
                {
                    "role": str(item.get("role") or ""),
                    "content": str(item.get("content") or ""),
                }
                for item in raw_history
                if isinstance(item, dict) and item.get("content")
            ]
        try:
            result = await orchestrator.run_turn(
                project_id=project_id,
                message=str(msg_data.get("message") or ""),
                history=clean_history,
                scene_json=msg_data.get("sceneJson"),
                snapshot_base64=msg_data.get("snapshotBase64"),
                deep_think=bool(msg_data.get("deepThink", False)),
                model_overrides=msg_data.get("modelOverrides"),
                ws_send=ws_send,
            )
            await websocket.send_json({"type": "chat_result", **result})
        except WebSocketDisconnect:
            return
        except Exception as exc:
            with contextlib.suppress(Exception):
                await websocket.send_json(
                    {
                        "type": "error",
                        "message": redact_secrets(str(exc)),
                        "correlationId": cid,
                    }
                )

    try:
        while True:
            data = await websocket.receive_json()
            if not isinstance(data, dict):
                continue
            msg_type = str(data.get("type") or "")

            if msg_type == "ping":
                await websocket.send_json(
                    {
                        "type": "pong",
                        "projectId": project_id,
                        "correlationId": get_correlation_id(),
                    }
                )
            elif msg_type == "snapshot_response":
                if pending_snapshot_fut is not None and not pending_snapshot_fut.done():
                    raw_snap = data.get("snapshotBase64")
                    pending_snapshot_fut.set_result(
                        str(raw_snap) if isinstance(raw_snap, str) else None
                    )
            elif msg_type == "chat":
                task = asyncio.create_task(_run_chat_task(data))
                active_tasks.add(task)
                task.add_done_callback(active_tasks.discard)
    except WebSocketDisconnect:
        pass
    finally:
        if pending_snapshot_fut is not None and not pending_snapshot_fut.done():
            pending_snapshot_fut.cancel()
        for task in list(active_tasks):
            task.cancel()
        if active_tasks:
            await asyncio.gather(*active_tasks, return_exceptions=True)
