"""Soyut altyapı adaptörleri (Storage, Cache, Queue) birim testleri."""

from pathlib import Path

import pytest
from api.core.exceptions import StorageSecurityError
from api.infra.cache import InMemoryLRUCache
from api.infra.queue import InProcessAsyncQueue, QueuedJob
from api.infra.storage import LocalDiskStorage


@pytest.mark.asyncio
async def test_local_disk_storage(tmp_path: Path) -> None:
    storage = LocalDiskStorage(base_dir=tmp_path)
    key, sha, size = await storage.save_bytes("proj/test.png", b"png-bytes")
    assert key == "proj/test.png"
    assert size == 9
    assert len(sha) == 64
    assert await storage.exists("proj/test.png") is True
    assert await storage.read_bytes("proj/test.png") == b"png-bytes"

    with pytest.raises(StorageSecurityError):
        await storage.read_bytes("../../secret.txt")


@pytest.mark.asyncio
async def test_in_memory_cache_and_queue() -> None:
    cache = InMemoryLRUCache(maxsize=4, default_ttl=60)
    await cache.set("k1", {"ok": True})
    assert await cache.get("k1") == {"ok": True}
    await cache.delete("k1")
    assert await cache.get("k1") is None

    queue = InProcessAsyncQueue(maxsize=8)
    job = QueuedJob(job_type="relight", payload={"layerId": "l1"}, correlation_id="cid-1")
    job_id = await queue.enqueue(job)
    assert job_id == job.job_id
    assert queue.size() == 1
    popped = await queue.dequeue()
    assert popped.job_type == "relight"
    assert queue.size() == 0
