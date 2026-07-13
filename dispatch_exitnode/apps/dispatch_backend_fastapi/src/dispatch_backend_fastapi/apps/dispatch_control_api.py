from __future__ import annotations

import asyncio
import contextlib

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from ..common.config import get_dispatch_control_settings
from ..commerce.service import get_commerce_service
from ..dispatch_control.routes.admin import router as admin_router
from ..dispatch_control.routes.internal import router as internal_router
from ..dispatch_control.routes.public import router as public_router


app = FastAPI(
    title="Dispatch Control",
    version="0.1.0",
    summary="Dispatch control API composed from dispatch_exitnode backend modules",
)
settings = get_dispatch_control_settings()


async def _settlement_worker() -> None:
    commerce_service = get_commerce_service()
    interval_seconds = max(settings.order_settlement_interval_ms, 1000) / 1000
    batch_size = max(1, settings.order_settlement_batch_size)

    while True:
        try:
            pending_orders = commerce_service.store.list_pending_settlement_orders(batch_size)
            for order in pending_orders:
                try:
                    commerce_service.attempt_order_settlement(order.id)
                except Exception:
                    continue
        finally:
            await asyncio.sleep(interval_seconds)


@app.on_event("startup")
async def _start_settlement_worker() -> None:
    app.state.settlement_worker = asyncio.create_task(_settlement_worker())


@app.on_event("shutdown")
async def _stop_settlement_worker() -> None:
    task = getattr(app.state, "settlement_worker", None)
    if task is None:
        return
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_allowed_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(admin_router)
app.include_router(public_router)
app.include_router(internal_router)
