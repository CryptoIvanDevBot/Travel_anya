import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm.exc import StaleDataError
from starlette.exceptions import HTTPException

from . import ai, auth, destinations, media, places, portability, workspace
from .db import Session
from .live import live

app = FastAPI(title="Our Next Adventure", version="1.0.0", docs_url=None, redoc_url=None, openapi_url=None)
for router in (auth.router, destinations.router, media.router, workspace.router, portability.router, ai.router, places.router):
    app.include_router(router, prefix="/api/v1")
app.add_api_websocket_route("/ws/", live)

@app.middleware("http")
async def security(request: Request, call_next):
    if request.method not in {"GET", "HEAD", "OPTIONS"} and request.headers.get("origin") != auth.origin:
        return JSONResponse({"error": "Запрос отклонён: неверный origin"}, status_code=403)
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    logging.getLogger("uvicorn.error").info("method=%s status=%s", request.method, response.status_code)
    return response

@app.exception_handler(HTTPException)
async def http_error(_, error):
    return JSONResponse({"error": error.detail}, status_code=error.status_code, headers=error.headers)

@app.exception_handler(RequestValidationError)
async def validation_error(_, error):
    details = [{"field": ".".join(map(str, item["loc"])), "message": item["msg"]} for item in error.errors()]
    return JSONResponse({"error": "Проверьте заполнение полей", "details": details}, status_code=422)

@app.exception_handler(StaleDataError)
async def stale_error(_, error):
    return JSONResponse({"error": "Карточка изменилась. Загрузите свежую версию и проверьте свои правки."}, status_code=409)

@app.get("/health")
def health():
    with Session() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok"}
