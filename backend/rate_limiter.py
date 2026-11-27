"""Rate limiter supporting Redis backend with automatic in-memory fallback for dev/test,
and mandatory Redis enforcement in production mode.

Configured via environment variables:
  APP_ENV: (e.g. 'production', 'development', 'testing')
  REDIS_URL: (e.g. redis://localhost:6379/0)
"""
import logging
import os
import secrets
import threading
import time
from typing import Dict, List

from fastapi import HTTPException

logger = logging.getLogger("syncspace.ratelimit")

APP_ENV = os.getenv("APP_ENV", "development").lower()
if APP_ENV not in {"development", "testing", "production"}:
    raise RuntimeError("APP_ENV must be development, testing, or production.")
REDIS_URL = os.getenv("REDIS_URL", "").strip()
_redis_client = None


def init_redis_client(app_env: str = APP_ENV, redis_url: str = REDIS_URL):
    """Initializes and verifies the Redis client according to environment rules."""
    global _redis_client
    if app_env == "production":
        if not redis_url:
            raise RuntimeError(
                "REDIS_URL environment variable is mandatory in production mode (APP_ENV=production) "
                "for distributed multi-worker rate limiting."
            )
        try:
            import redis
            client = redis.Redis.from_url(
                redis_url,
                decode_responses=True,
                socket_connect_timeout=3,
                socket_timeout=3,
            )
            client.ping()
            _redis_client = client
            logger.info("Connected to production Redis rate limiter.")
            return client
        except Exception:
            _redis_client = None
            raise RuntimeError(
                "Failed to connect to mandatory production Redis rate limiter."
            )
    else:
        # Development / Testing: Optional Redis with graceful in-memory fallback
        if redis_url:
            try:
                import redis
                client = redis.Redis.from_url(
                    redis_url,
                    decode_responses=True,
                    socket_connect_timeout=3,
                    socket_timeout=3,
                )
                client.ping()
                _redis_client = client
                logger.info("Connected to Redis rate limiter.")
                return client
            except Exception as exc:
                logger.warning("Optional Redis unavailable; using in-memory rate limiting (%s).", type(exc).__name__)
                _redis_client = None
        else:
            _redis_client = None
    return None


# Initialize on import
try:
    init_redis_client()
except RuntimeError as err:
    # Only re-raise if explicitly running in production
    if APP_ENV == "production":
        raise


class RateLimiter:
    """Sliding-window rate limiter with Redis backend and thread-safe in-memory fallback."""

    _REDIS_CHECK_SCRIPT = """
        local cutoff = tonumber(ARGV[1])
        local limit = tonumber(ARGV[2])
        local now = tonumber(ARGV[3])
        local member = ARGV[4]
        local ttl = tonumber(ARGV[5])
        redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff)
        local count = redis.call('ZCARD', KEYS[1])
        if count >= limit then
            return 0
        end
        redis.call('ZADD', KEYS[1], now, member)
        redis.call('EXPIRE', KEYS[1], ttl)
        return 1
    """

    def __init__(self, max_attempts: int, window_seconds: int, prefix: str = "rl"):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self.prefix = prefix
        self._memory_store: Dict[str, List[float]] = {}
        self._lock = threading.Lock()

    def check(self, key: str, custom_error_message: str | None = None) -> None:
        """Checks rate limit for the given key. Raises HTTPException(429) if exceeded."""
        full_key = f"{self.prefix}:{key}"
        now = time.time()
        cutoff = now - self.window_seconds
        env = os.getenv("APP_ENV", APP_ENV).lower()

        if _redis_client is not None:
            try:
                allowed = _redis_client.eval(
                    self._REDIS_CHECK_SCRIPT,
                    1,
                    full_key,
                    cutoff,
                    self.max_attempts,
                    now,
                    secrets.token_urlsafe(18),
                    self.window_seconds + 5,
                )
                if not allowed:
                    msg = custom_error_message or f"Too many attempts. Wait {int(self.window_seconds / 60)} minutes and try again."
                    raise HTTPException(status_code=429, detail=msg)
                return
            except HTTPException:
                raise
            except Exception as exc:
                if env == "production":
                    logger.error("Production Redis rate limiter failed (%s).", type(exc).__name__)
                    raise HTTPException(status_code=503, detail="Rate limiter service is currently unavailable.")
                logger.warning("Redis rate limit check failed; using development fallback (%s).", type(exc).__name__)

        # In production, do NOT fall back to in-memory store
        if env == "production":
            raise HTTPException(
                status_code=503,
                detail="Production environment requires an active Redis rate limiter connection."
            )

        # In-memory sliding window fallback for development & testing
        with self._lock:
            if len(self._memory_store) > 1000:
                for stored_key, timestamps in list(self._memory_store.items()):
                    retained = [ts for ts in timestamps if ts >= cutoff]
                    if retained:
                        self._memory_store[stored_key] = retained
                    else:
                        self._memory_store.pop(stored_key, None)
            attempts = [ts for ts in self._memory_store.get(full_key, []) if ts >= cutoff]
            if len(attempts) >= self.max_attempts:
                msg = custom_error_message or f"Too many attempts. Wait {int(self.window_seconds / 60)} minutes and try again."
                raise HTTPException(status_code=429, detail=msg)
            attempts.append(now)
            self._memory_store[full_key] = attempts

    def clear(self, key: str) -> None:
        """Clears the rate limit count for a key upon successful action."""
        full_key = f"{self.prefix}:{key}"
        if _redis_client is not None:
            try:
                _redis_client.delete(full_key)
            except Exception as exc:
                logger.warning("Redis rate-limit reset failed (%s).", type(exc).__name__)
        with self._lock:
            self._memory_store.pop(full_key, None)


# Default pre-configured limiters
login_limiter = RateLimiter(max_attempts=10, window_seconds=15 * 60, prefix="syncspace:auth:login")
login_ip_limiter = RateLimiter(max_attempts=100, window_seconds=15 * 60, prefix="syncspace:auth:ip")
registration_limiter = RateLimiter(max_attempts=10, window_seconds=60 * 60, prefix="syncspace:auth:register")
invitation_accept_limiter = RateLimiter(max_attempts=30, window_seconds=60 * 60, prefix="syncspace:auth:invitation")
password_reset_request_limiter = RateLimiter(max_attempts=20, window_seconds=60 * 60, prefix="syncspace:auth:recovery-ip")
password_reset_email_limiter = RateLimiter(max_attempts=3, window_seconds=60 * 60, prefix="syncspace:auth:recovery-email")
password_reset_limiter = RateLimiter(max_attempts=20, window_seconds=60 * 60, prefix="syncspace:auth:reset")
invitation_limiter = RateLimiter(max_attempts=20, window_seconds=60 * 60, prefix="syncspace:auth:invite-send")
upload_limiter = RateLimiter(max_attempts=10, window_seconds=15 * 60, prefix="syncspace:uploads")
alert_limiter = RateLimiter(max_attempts=5, window_seconds=60 * 60, prefix="syncspace:alerts")
mutation_limiter = RateLimiter(max_attempts=180, window_seconds=60, prefix="syncspace:api:mutations")
advisor_limiter = RateLimiter(max_attempts=10, window_seconds=60, prefix="syncspace:advisor")

