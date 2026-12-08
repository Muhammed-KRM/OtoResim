"""9 tablolu veritabanı, @trace_call ve izole hata loglama testleri."""

import pytest
from api.core.observability import correlation_id_ctx, trace_call
from api.db.log_repository import LogRepository
from api.db.models import AIRequestLog, CommandAuditLog, ErrorLog, FunctionTraceLog, Project
from sqlalchemy import select


@pytest.mark.asyncio
async def test_all_observability_tables_and_trace_decorator(db_session_factory) -> None:
    repo = LogRepository(session_factory=db_session_factory)
    token = correlation_id_ctx.set("corr-test-1")
    try:

        @trace_call(repo_factory=lambda: repo)
        async def sample_op(layer_name: str, api_key: str) -> dict[str, str]:
            return {"created": layer_name, "tokenEcho": api_key}

        out = await sample_op("Kilictaki", "sk-mysecret99999999")
        assert out["created"] == "Kilictaki"

        @trace_call(repo_factory=lambda: repo)
        async def failing_op(layer_id: str) -> None:
            raise RuntimeError(f"Kirilan katman: {layer_id}")

        with pytest.raises(RuntimeError):
            await failing_op("layer-42")

        await repo.write_command_audit(
            project_id="proj-1",
            correlation_id="corr-test-1",
            actor="ai_agent",
            command_id="text.warp_edge",
            params={"layerId": "l1", "bendDeg": -5},
            scene_hash_before="aaa",
            scene_hash_after="bbb",
            duration_ms=2.4,
        )
        await repo.write_ai_request(
            correlation_id="corr-test-1",
            provider="antigravity_proxy",
            model_name="gemini-3.1-flash-image",
            task_type="relight",
            prompt_summary="Match rim light key=sk-secret99999999",
            latency_ms=120.5,
            http_status=200,
            retry_count=0,
            success=True,
        )
    finally:
        correlation_id_ctx.reset(token)

    async with db_session_factory() as session:
        session.add(
            Project(
                id="proj-1",
                name="Test",
                mode="free",
                width=1920,
                height=1080,
                scene_json={"layers": []},
            )
        )
        await session.commit()

        traces = (await session.execute(select(FunctionTraceLog))).scalars().all()
        errors = (await session.execute(select(ErrorLog))).scalars().all()
        audits = (await session.execute(select(CommandAuditLog))).scalars().all()
        ai_reqs = (await session.execute(select(AIRequestLog))).scalars().all()

        assert len(traces) == 2
        ok_trace = next(t for t in traces if t.status == "OK")
        assert ok_trace.masked_args_json["api_key"] == "***REDACTED***"
        assert "sk-mysecret99999999" not in ok_trace.return_summary

        assert len(errors) == 1
        assert errors[0].error_type == "RuntimeError"
        assert "layer-42" in str(errors[0].context_vars_json)

        assert len(audits) == 1 and audits[0].actor == "ai_agent"
        assert len(ai_reqs) == 1 and "***REDACTED***" in ai_reqs[0].prompt_summary
