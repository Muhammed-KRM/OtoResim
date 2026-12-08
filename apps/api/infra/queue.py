"""Soyut iş kuyruğu arayüzü ve hafif async kuyruk adaptörü (ileride Redis/RabbitMQ)."""

import asyncio
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any
from uuid import uuid4


@dataclass(slots=True)
class QueuedJob:
    """Kuyruğa alınan asenkron görev tanımı."""

    job_type: str
    payload: dict[str, Any]
    correlation_id: str
    job_id: str = field(default_factory=lambda: str(uuid4()))


class JobQueue(ABC):
    """Görev kuyruğu sözleşmesi (InProcessAsyncQueue <-> Redis/RabbitMQ)."""

    @abstractmethod
    async def enqueue(self, job: QueuedJob) -> str:
        """Görevi kuyruğa ekler ve job_id döndürür."""

    @abstractmethod
    async def dequeue(self) -> QueuedJob:
        """Kuyruktan sıradaki görevi çeker."""

    @abstractmethod
    def size(self) -> int:
        """Bekleyen görev sayısını döndürür."""


class InProcessAsyncQueue(JobQueue):
    """Tek süreçli FastAPI için hafif asyncio.Queue adaptörü."""

    def __init__(self, maxsize: int = 256) -> None:
        self._queue: asyncio.Queue[QueuedJob] = asyncio.Queue(maxsize=maxsize)

    async def enqueue(self, job: QueuedJob) -> str:
        await self._queue.put(job)
        return job.job_id

    async def dequeue(self) -> QueuedJob:
        return await self._queue.get()

    def size(self) -> int:
        return self._queue.qsize()
