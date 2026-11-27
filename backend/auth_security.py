import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session, joinedload

import models
from database import get_db


SESSION_SECONDS = 60 * 60 * 12
ENVIRONMENT = os.getenv("APP_ENV", "development").strip().lower()
if ENVIRONMENT not in {"development", "testing", "production"}:
    raise RuntimeError("APP_ENV must be development, testing, or production.")
COOKIE_NAME = "__Host-syncspace_session" if ENVIRONMENT == "production" else "syncspace_session"
_configured_secret = os.getenv("AUTH_SECRET_KEY")
_placeholder_secret = bool(
    _configured_secret
    and _configured_secret.strip().lower().startswith(("replace-with-", "change-me-", "your-secret-"))
)
if ENVIRONMENT == "production" and (
    not _configured_secret
    or len(_configured_secret.encode("utf-8")) < 32
    or _placeholder_secret
    or len(set(_configured_secret)) < 8
):
    raise RuntimeError("AUTH_SECRET_KEY must be a non-placeholder random secret of at least 32 bytes in production.")
_secret_key = (_configured_secret or secrets.token_urlsafe(48)).encode("utf-8")


def _b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=64)
    return "scrypt$16384$" + _b64encode(salt) + "$" + _b64encode(digest)


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, cost, salt_text, digest_text = stored_hash.split("$", 3)
        if algorithm != "scrypt" or cost != "16384":
            return False
        salt = _b64decode(salt_text)
        expected = _b64decode(digest_text)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=len(expected))
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


RESET_TOKEN_SECONDS = 60 * 60  # 1 hour


def create_password_reset_token(user_id: int, email: str, session_version: int) -> str:
    now = int(time.time())
    header = _b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64encode(json.dumps({
        "sub": str(user_id),
        "email": email,
        "purpose": "password_reset",
        "ver": int(session_version),
        "iat": now,
        "exp": now + RESET_TOKEN_SECONDS,
        "jti": secrets.token_urlsafe(12),
    }, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header}.{payload}".encode("ascii")
    signature = hmac.new(_secret_key, signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64encode(signature)}"


def decode_password_reset_token(token: str) -> dict:
    try:
        header, payload, signature = token.split(".", 2)
        expected = hmac.new(_secret_key, f"{header}.{payload}".encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(expected, _b64decode(signature)):
            raise ValueError("bad signature")
        token_header = json.loads(_b64decode(header))
        claims = json.loads(_b64decode(payload))
        if token_header.get("alg") != "HS256":
            raise ValueError("bad algorithm")
        if claims.get("purpose") != "password_reset":
            raise ValueError("bad purpose")
        if int(claims.get("exp", 0)) <= int(time.time()):
            raise ValueError("expired token")
        return claims
    except (ValueError, TypeError, json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired password reset link.")


def create_session_token(user_id: int, organization_id: int, session_version: int = 0) -> str:
    now = int(time.time())
    header = _b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64encode(json.dumps({
        "sub": str(user_id),
        "org": int(organization_id),
        "ver": int(session_version),
        "iat": now,
        "exp": now + SESSION_SECONDS,
        "jti": secrets.token_urlsafe(12),
    }, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header}.{payload}".encode("ascii")
    signature = hmac.new(_secret_key, signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64encode(signature)}"


def decode_session_token(token: str) -> dict:
    try:
        header, payload, signature = token.split(".", 2)
        expected = hmac.new(_secret_key, f"{header}.{payload}".encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(expected, _b64decode(signature)):
            raise ValueError("bad signature")
        token_header = json.loads(_b64decode(header))
        claims = json.loads(_b64decode(payload))
        if token_header.get("alg") != "HS256" or int(claims.get("exp", 0)) <= int(time.time()):
            raise ValueError("expired token")
        return claims
    except (ValueError, TypeError, json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to continue.")


def set_session_cookie(response: Response, user_id: int, organization_id: int, session_version: int = 0):
    response.set_cookie(
        key=COOKIE_NAME,
        value=create_session_token(user_id, organization_id, session_version),
        httponly=True,
        secure=ENVIRONMENT == "production",
        samesite="lax",
        max_age=SESSION_SECONDS,
        path="/",
    )


def clear_session_cookie(response: Response):
    response.delete_cookie(
        key=COOKIE_NAME,
        httponly=True,
        secure=ENVIRONMENT == "production",
        samesite="lax",
        path="/",
    )
    if ENVIRONMENT == "production":
        # Clear the prior cookie name during rollout; current production
        # sessions use the __Host- prefix to prevent subdomain cookie injection.
        response.delete_cookie(
            key="syncspace_session",
            httponly=True,
            secure=True,
            samesite="lax",
            path="/",
        )


@dataclass
class AuthContext:
    user: models.User
    organization: models.Organization
    membership: models.Membership


def get_current_context(request: Request, db: Session = Depends(get_db)) -> AuthContext:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to continue.")
    claims = decode_session_token(token)
    try:
        user_id = int(claims["sub"])
        organization_id = int(claims["org"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to continue.")

    membership = (
        db.query(models.Membership)
        .options(joinedload(models.Membership.user), joinedload(models.Membership.organization))
        .filter(
            models.Membership.user_id == user_id,
            models.Membership.organization_id == organization_id,
            models.Membership.is_active.is_(True),
        )
        .first()
    )
    if not membership or not membership.user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This account no longer has workspace access.")
    try:
        token_version = int(claims["ver"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to continue.")
    if token_version != membership.user.session_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This session is no longer active. Sign in again.")
    return AuthContext(user=membership.user, organization=membership.organization, membership=membership)


def require_roles(*allowed_roles: str):
    def dependency(context: AuthContext = Depends(get_current_context)) -> AuthContext:
        if context.membership.role not in allowed_roles:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Your role does not allow this action.")
        return context
    return dependency
