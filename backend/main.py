import math
import os
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from database import initialize_database
from rate_limiter import mutation_limiter

APP_ENV = os.getenv("APP_ENV", "development").strip().lower()
if APP_ENV not in {"development", "testing", "production"}:
    raise RuntimeError("APP_ENV must be development, testing, or production.")

from routers import advisor, analytics, auth, smart_grid, sync

docs_enabled = APP_ENV != "production"
app = FastAPI(
    title="SyncSpace AI API",
    docs_url="/docs" if docs_enabled else None,
    redoc_url="/redoc" if docs_enabled else None,
    openapi_url="/openapi.json" if docs_enabled else None,
)


class RequestBodyLimitMiddleware:
    """Bound bodies before multipart parsing can spool them to disk."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        is_upload = any(marker in path for marker in ("/schematic/", "/schedules/upload/", "/meter-data/upload/", "/telemetry/upload-csv"))
        limit = 10 * 1024 * 1024 + 64 * 1024 if is_upload else 1024 * 1024
        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        content_length = headers.get(b"content-length")
        if content_length:
            try:
                if int(content_length) > limit:
                    await self._too_large(scope, receive, send)
                    return
            except ValueError:
                response = JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})
                await response(scope, receive, send)
                return

        # Buffer only up to the route-specific cap before handing the body to
        # Starlette. Raising from receive() is caught by multipart/JSON parsers
        # and can otherwise become a misleading 400 instead of a 413.
        chunks = []
        received = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                async def disconnected_receive():
                    nonlocal chunks
                    if chunks:
                        body = b"".join(chunks)
                        chunks = []
                        return {"type": "http.request", "body": body, "more_body": True}
                    return message

                await self.app(scope, disconnected_receive, send)
                return
            if message["type"] != "http.request":
                continue

            body_chunk = message.get("body", b"")
            received += len(body_chunk)
            if received > limit:
                await self._too_large(scope, receive, send)
                return
            chunks.append(body_chunk)
            if not message.get("more_body", False):
                break

        body = b"".join(chunks)
        body_sent = False

        async def replay_receive():
            nonlocal body_sent
            if not body_sent:
                body_sent = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        await self.app(scope, replay_receive, send)

    async def _too_large(self, scope, receive, send):
        headers = {
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            "Cache-Control": "no-store",
        }
        if APP_ENV == "production":
            headers["Strict-Transport-Security"] = "max-age=31536000"
        response = JSONResponse(status_code=413, content={"detail": "Request body is too large."}, headers=headers)
        await response(scope, receive, send)


app.add_middleware(RequestBodyLimitMiddleware)
FRONTEND_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv("FRONTEND_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173").split(",")
    if origin.strip()
]
FRONTEND_BASE_URL = os.getenv("FRONTEND_BASE_URL", "").strip().rstrip("/")
if APP_ENV == "production":
    if not FRONTEND_ORIGINS:
        raise RuntimeError("FRONTEND_ORIGINS must contain the production frontend origin(s).")
    for origin in FRONTEND_ORIGINS:
        parsed = urlsplit(origin)
        if parsed.scheme != "https" or not parsed.netloc or parsed.path or parsed.query or parsed.fragment:
            raise RuntimeError("Production FRONTEND_ORIGINS entries must be exact HTTPS origins.")
    if not FRONTEND_BASE_URL:
        raise RuntimeError("FRONTEND_BASE_URL must identify the production frontend URL for email links.")
    frontend_url = urlsplit(FRONTEND_BASE_URL)
    configured_hosts = {urlsplit(origin).netloc for origin in FRONTEND_ORIGINS}
    if (
        frontend_url.scheme != "https"
        or not frontend_url.netloc
        or frontend_url.netloc not in configured_hosts
        or frontend_url.query
        or frontend_url.fragment
        or frontend_url.username
        or frontend_url.password
    ):
        raise RuntimeError("FRONTEND_BASE_URL must use HTTPS and match one configured frontend origin.")

if APP_ENV != "production":
    initialize_database()


@app.middleware("http")
async def verify_browser_origin(request: Request, call_next):
    origin = request.headers.get("origin")
    if origin and request.method not in {"GET", "HEAD", "OPTIONS"} and origin.rstrip("/") not in FRONTEND_ORIGINS:
        return JSONResponse(status_code=403, content={"detail": "This browser origin is not allowed."})
    return await call_next(request)


@app.middleware("http")
async def limit_mutating_api_requests(request: Request, call_next):
    if request.url.path.startswith("/api/") and request.method not in {"GET", "HEAD", "OPTIONS"}:
        client_ip = request.client.host if request.client else "unknown"
        try:
            mutation_limiter.check(client_ip)
        except HTTPException as error:
            return JSONResponse(status_code=error.status_code, content={"detail": error.detail})
    return await call_next(request)


# Register CORSMiddleware outside origin/rate/body-limit middlewares so 403/413/429
# responses still carry Access-Control-Allow-Origin for configured browser origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=FRONTEND_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
    if request.url.path not in {"/docs", "/redoc", "/openapi.json"}:
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        )
    if APP_ENV == "production":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
    return response


app.include_router(auth.router)
app.include_router(sync.router)
app.include_router(analytics.router)
app.include_router(advisor.router)
app.include_router(smart_grid.router)

@app.get("/")
def read_root():
    return {"message": "SyncSpace AI Backend is running!", "status": "success"}


def _sanitize_nonfinite(value):
    if isinstance(value, float) and not math.isfinite(value):
        if math.isnan(value):
            return "NaN"
        return "Infinity" if value > 0 else "-Infinity"
    if isinstance(value, dict):
        return {k: _sanitize_nonfinite(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_sanitize_nonfinite(item) for item in value]
    if isinstance(value, tuple):
        return [_sanitize_nonfinite(item) for item in value]
    return value


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    safe_errors = _sanitize_nonfinite(
        jsonable_encoder(exc.errors(), custom_encoder={float: _sanitize_nonfinite})
    )
    return JSONResponse(status_code=422, content={"detail": safe_errors})
