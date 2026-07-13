from fastapi import FastAPI

from ..traffic_server.routes.internal import router as internal_router


app = FastAPI(
    title="Traffic Server",
    version="0.1.0",
    summary="Traffic policy API composed from dispatch_exitnode backend modules",
)
app.include_router(internal_router)
