from datetime import datetime, timedelta, timezone
import hashlib
import os
import re
import secrets
from urllib.parse import quote
from sqlalchemy import update

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status
from google.auth import exceptions as google_auth_exceptions
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.oauth2 import id_token
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

import models
import schemas
from auth_security import (
    AuthContext,
    COOKIE_NAME,
    clear_session_cookie,
    create_password_reset_token,
    decode_password_reset_token,
    decode_session_token,
    hash_password,
    require_roles,
    set_session_cookie,
    verify_password,
)
from database import get_db
from email_service import send_invitation_email, send_password_reset_email
from rate_limiter import (
    invitation_accept_limiter,
    invitation_limiter,
    login_ip_limiter,
    login_limiter,
    password_reset_email_limiter,
    password_reset_limiter,
    password_reset_request_limiter,
    registration_limiter,
)


router = APIRouter(prefix="/api/v1/auth", tags=["Authentication & workspace"])
EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
_configured_frontend_url = os.getenv("FRONTEND_BASE_URL", "").strip().rstrip("/")
if _configured_frontend_url:
    FRONTEND_BASE_URL = _configured_frontend_url
else:
    _frontend_origins = [value.strip().rstrip("/") for value in os.getenv(
        "FRONTEND_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173"
    ).split(",") if value.strip()]
    FRONTEND_BASE_URL = _frontend_origins[0] if _frontend_origins else "http://127.0.0.1:5173"


def _frontend_token_link(kind: str, token: str) -> str:
    return f"{FRONTEND_BASE_URL}/#{kind}={quote(token, safe='')}"
_DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(32))


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def normalized_email(value: str) -> str:
    email = value.strip().lower()
    if not EMAIL_PATTERN.fullmatch(email):
        raise HTTPException(status_code=422, detail="Enter a valid email address.")
    return email


def verified_google_identity(credential: str) -> dict:
    client_id = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured for this deployment.")
    try:
        claims = id_token.verify_oauth2_token(credential, GoogleAuthRequest(), client_id)
    except google_auth_exceptions.TransportError:
        raise HTTPException(status_code=503, detail="Google could not verify the sign-in right now. Try again.")
    except ValueError:
        raise HTTPException(status_code=401, detail="Google sign-in could not be verified. Please try again.")

    if claims.get("aud") != client_id or claims.get("iss") not in {"accounts.google.com", "https://accounts.google.com"}:
        raise HTTPException(status_code=401, detail="Google sign-in could not be verified. Please try again.")
    if claims.get("email_verified") is not True or not claims.get("sub") or not claims.get("email"):
        raise HTTPException(status_code=401, detail="Use a Google account with a verified email address.")
    claims["email"] = normalized_email(claims["email"])
    return claims


def session_payload(user: models.User, membership: models.Membership) -> dict:
    organization = membership.organization
    return {
        "user": {"id": user.id, "email": user.email, "full_name": user.full_name},
        "organization": {
            "id": organization.id,
            "name": organization.name,
            "organization_type": organization.organization_type,
            "state": organization.state,
            "tariff_rate": organization.tariff_rate,
            "tariff_mode": organization.tariff_mode,
            "peak_tariff_rate": organization.peak_tariff_rate,
            "offpeak_tariff_rate": organization.offpeak_tariff_rate,
            "peak_start_time": organization.peak_start_time,
            "peak_end_time": organization.peak_end_time,
            "effective_tariff_rate": organization.effective_tariff_rate,
            "carbon_factor": organization.carbon_factor,
            "operating_hours": organization.operating_hours,
            "bbps_partner": organization.bbps_partner,
            "payment_portal_url": organization.payment_portal_url,
        },
        "role": membership.role,
    }


def invite_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@router.post("/register", response_model=schemas.SessionView, status_code=status.HTTP_201_CREATED)
def register(payload: schemas.RegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    registration_limiter.check(_client_ip(request))
    email = normalized_email(payload.email)
    if db.query(models.User.id).filter(models.User.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists. Sign in or use your invitation link.")

    try:
        organization = models.Organization(
            name=payload.organization_name.strip(),
            organization_type=payload.organization_type.strip(),
            state=payload.state.strip(),
        )
        user = models.User(email=email, full_name=payload.full_name.strip(), password_hash=hash_password(payload.password))
        db.add_all([organization, user])
        db.flush()
        membership = models.Membership(user_id=user.id, organization_id=organization.id, role="owner", is_active=True)
        db.add(membership)
        # A new workspace starts empty. Legacy unscoped facilities must never be
        # assigned to a newly registering organization.
        db.commit()
        db.refresh(user)
        db.refresh(membership)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists. Sign in or use your invitation link.")
    except Exception:
        db.rollback()
        raise

    set_session_cookie(response, user.id, organization.id, user.session_version)
    return session_payload(user, membership)


@router.post("/register-invitation", response_model=schemas.SessionView, status_code=status.HTTP_201_CREATED)
def register_from_invitation(payload: schemas.InvitationRegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    invitation_accept_limiter.check(_client_ip(request))
    email = normalized_email(payload.email)
    invitation = db.query(models.Invitation).filter(models.Invitation.token_hash == invite_digest(payload.token)).first()
    now = models.utc_now()
    expires_at = (
        invitation.expires_at.replace(tzinfo=timezone.utc)
        if invitation and invitation.expires_at.tzinfo is None
        else (invitation.expires_at.astimezone(timezone.utc) if invitation else None)
    )
    if not invitation or invitation.accepted_at or expires_at <= now:
        raise HTTPException(status_code=400, detail="This invitation is invalid or has expired.")
    if invitation.email != email:
        raise HTTPException(status_code=403, detail="Use the email address this invitation was sent to.")

    organization = db.query(models.Organization).filter(models.Organization.id == invitation.organization_id).first()
    if not organization:
        raise HTTPException(status_code=400, detail="The invited workspace is no longer available.")

    user = db.query(models.User).filter(models.User.email == email).first()
    if user:
        if not verify_password(payload.password, user.password_hash):
            raise HTTPException(status_code=401, detail="That email already has an account. Use its existing password.")
        if not user.is_active:
            raise HTTPException(status_code=403, detail="This account is disabled. Ask a workspace owner for help.")
        membership = (
            db.query(models.Membership)
            .filter(models.Membership.user_id == user.id, models.Membership.organization_id == organization.id)
            .first()
        )
        other_active = (
            db.query(models.Membership)
            .filter(models.Membership.user_id == user.id, models.Membership.is_active.is_(True))
            .first()
        )
        if other_active and (not membership or other_active.id != membership.id):
            raise HTTPException(status_code=409, detail="This account already belongs to another workspace. Use a separate work account for now.")
        if membership and membership.is_active:
            raise HTTPException(status_code=409, detail="This account already belongs to this workspace.")
    else:
        try:
            schemas.validate_strong_password(payload.password)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error))
        user = models.User(email=email, full_name=payload.full_name.strip(), password_hash=hash_password(payload.password))
        db.add(user)
        db.flush()
        membership = None

    try:
        if membership:
            membership.role = invitation.role
            membership.is_active = True
        else:
            membership = models.Membership(
                user_id=user.id,
                organization_id=organization.id,
                role=invitation.role,
                is_active=True,
            )
            db.add(membership)
        invitation.accepted_at = now
        db.commit()
        db.refresh(user)
        db.refresh(membership)
    except Exception:
        db.rollback()
        raise

    set_session_cookie(response, user.id, organization.id, user.session_version)
    return session_payload(user, membership)


@router.post("/google/register", response_model=schemas.SessionView, status_code=status.HTTP_201_CREATED)
def register_with_google(payload: schemas.GoogleRegisterRequest, response: Response, request: Request, db: Session = Depends(get_db)):
    client_ip = _client_ip(request)
    registration_limiter.check(client_ip)
    login_ip_limiter.check(client_ip)
    rate_key = f"{client_ip}:google-register"
    login_limiter.check(rate_key)
    claims = verified_google_identity(payload.credential)
    email = claims["email"]
    google_sub = claims["sub"]
    if db.query(models.User.id).filter(
        (models.User.email == email) | (models.User.google_sub == google_sub)
    ).first():
        raise HTTPException(status_code=409, detail="This Google account already has a workspace. Switch to Sign in.")

    fallback_name = email.split("@", 1)[0][:120]
    full_name = str(claims.get("name") or fallback_name).strip()[:120] or fallback_name
    organization = models.Organization(
        name=payload.organization_name.strip(),
        organization_type=payload.organization_type.strip(),
        state=payload.state.strip(),
    )
    user = models.User(
        email=email,
        full_name=full_name,
        password_hash=hash_password(secrets.token_urlsafe(48)),
        google_sub=google_sub,
    )
    try:
        db.add_all([organization, user])
        db.flush()
        membership = models.Membership(user_id=user.id, organization_id=organization.id, role="owner", is_active=True)
        db.add(membership)
        db.commit()
        db.refresh(user)
        db.refresh(membership)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="This Google account already has a workspace. Switch to Sign in.")
    except Exception:
        db.rollback()
        raise

    login_limiter.clear(rate_key)
    set_session_cookie(response, user.id, organization.id, user.session_version)
    return session_payload(user, membership)


@router.post("/forgot-password")
def forgot_password(
    payload: schemas.ForgotPasswordRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Initiates a secure password reset flow via SMTP."""
    email = normalized_email(payload.email)
    password_reset_request_limiter.check(_client_ip(request))
    password_reset_email_limiter.check(hashlib.sha256(email.encode("utf-8")).hexdigest())
    user = db.query(models.User).filter(models.User.email == email, models.User.is_active.is_(True)).first()
    if user:
        token = create_password_reset_token(user.id, user.email, user.session_version)
        reset_link = _frontend_token_link("reset", token)
        background_tasks.add_task(
            send_password_reset_email,
            to=user.email,
            user_name=user.full_name,
            reset_link=reset_link,
        )
    # Always return a generic success message to prevent user enumeration
    return {"message": "If this email is registered, password reset instructions have been sent."}


@router.post("/reset-password")
def reset_password(payload: schemas.ResetPasswordRequest, request: Request, db: Session = Depends(get_db)):
    """Verifies token and sets a new password."""
    password_reset_limiter.check(_client_ip(request))
    claims = decode_password_reset_token(payload.token)
    try:
        user_id = int(claims["sub"])
        token_version = int(claims["ver"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid or expired password reset link.")
    user = db.query(models.User).filter(models.User.id == user_id, models.User.is_active.is_(True)).first()
    if not user:
        raise HTTPException(status_code=400, detail="Invalid or expired password reset link.")

    new_password_hash = hash_password(payload.new_password)
    updated = db.execute(
        update(models.User)
        .where(models.User.id == user_id, models.User.session_version == token_version)
        .values(password_hash=new_password_hash, session_version=models.User.session_version + 1)
    )
    if updated.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=400, detail="Invalid or expired password reset link.")
    db.commit()
    return {"message": "Your password has been successfully updated. Please sign in with your new password."}


@router.post("/google/login", response_model=schemas.SessionView)
def login_with_google(payload: schemas.GoogleLoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    client_ip = _client_ip(request)
    login_ip_limiter.check(client_ip)
    rate_key = f"{client_ip}:google-login"
    login_limiter.check(rate_key)
    claims = verified_google_identity(payload.credential)
    user = db.query(models.User).filter(models.User.google_sub == claims["sub"]).first()
    if not user:
        user = db.query(models.User).filter(models.User.email == claims["email"]).first()
        if not user:
            raise HTTPException(status_code=404, detail="No workspace uses this Google account yet. Choose Create workspace to sign up.")
        if not user.is_active:
            raise HTTPException(status_code=403, detail="This account is disabled. Ask a workspace owner for help.")
        if user.google_sub and user.google_sub != claims["sub"]:
            raise HTTPException(status_code=409, detail="This email is linked to a different Google account. Sign in with your existing method.")
        if not user.google_sub:
            user.google_sub = claims["sub"]
            try:
                db.commit()
                db.refresh(user)
            except IntegrityError:
                db.rollback()
                user = db.query(models.User).filter(models.User.google_sub == claims["sub"]).first()
                if not user:
                    raise HTTPException(status_code=409, detail="This Google account could not be linked. Try again.")

    if not user.is_active:
        raise HTTPException(status_code=403, detail="This account is disabled. Ask a workspace owner for help.")
    membership = (
        db.query(models.Membership)
        .options(joinedload(models.Membership.organization))
        .filter(models.Membership.user_id == user.id, models.Membership.is_active.is_(True))
        .order_by(models.Membership.id.asc())
        .first()
    )
    if not membership:
        raise HTTPException(status_code=403, detail="No active workspace is assigned to this account. Use a workspace invitation.")

    login_limiter.clear(rate_key)
    set_session_cookie(response, user.id, membership.organization_id, user.session_version)
    return session_payload(user, membership)


@router.post("/login", response_model=schemas.SessionView)
def login(payload: schemas.LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    email = normalized_email(payload.email)
    client_ip = _client_ip(request)
    login_ip_limiter.check(client_ip)
    email_key = hashlib.sha256(email.encode("utf-8")).hexdigest()
    limit_key = f"{client_ip}:{email_key}"
    login_limiter.check(limit_key)

    user = db.query(models.User).filter(models.User.email == email).first()
    password_ok = verify_password(payload.password, user.password_hash if user else _DUMMY_PASSWORD_HASH)
    if not user or not password_ok or not user.is_active:
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    membership = (
        db.query(models.Membership)
        .options(joinedload(models.Membership.organization))
        .filter(models.Membership.user_id == user.id, models.Membership.is_active.is_(True))
        .order_by(models.Membership.id.asc())
        .first()
    )
    if not membership:
        raise HTTPException(status_code=403, detail="No active workspace is assigned to this account. Use a workspace invitation.")

    login_limiter.clear(limit_key)
    set_session_cookie(response, user.id, membership.organization_id, user.session_version)
    return session_payload(user, membership)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response, request: Request, db: Session = Depends(get_db)):
    token = request.cookies.get(COOKIE_NAME)
    if token:
        try:
            claims = decode_session_token(token)
            user_id = int(claims["sub"])
            token_version = int(claims["ver"])
        except (HTTPException, KeyError, TypeError, ValueError):
            claims = None
        if claims:
            try:
                db.execute(
                    update(models.User)
                    .where(models.User.id == user_id, models.User.session_version == token_version)
                    .values(session_version=models.User.session_version + 1)
                )
                db.commit()
            except Exception:
                db.rollback()
                raise HTTPException(status_code=503, detail="Session sign-out could not be completed. Try again.")
    clear_session_cookie(response)


@router.get("/me", response_model=schemas.SessionView)
def read_session(context: AuthContext = Depends(require_roles("owner", "admin", "manager", "staff"))):
    return session_payload(context.user, context.membership)


@router.patch("/organization", response_model=schemas.OrganizationView)
def update_organization(
    changes: schemas.OrganizationUpdate,
    context: AuthContext = Depends(require_roles("owner", "admin")),
    db: Session = Depends(get_db),
):
    for field_name in changes.model_fields_set:
        value = getattr(changes, field_name)
        if value is None:
            continue
        if isinstance(value, str):
            value = value.strip()
        setattr(context.organization, field_name, value)
    db.commit()
    db.refresh(context.organization)
    return context.organization


@router.get("/members", response_model=list[schemas.MemberView])
def list_members(context: AuthContext = Depends(require_roles("owner", "admin")), db: Session = Depends(get_db)):
    return (
        db.query(models.Membership)
        .options(joinedload(models.Membership.user))
        .filter(models.Membership.organization_id == context.organization.id)
        .order_by(models.Membership.is_active.desc(), models.Membership.id.asc())
        .all()
    )


@router.patch("/members/{membership_id}", response_model=schemas.MemberView)
def update_member_role(
    membership_id: int,
    changes: schemas.MemberRoleUpdate,
    context: AuthContext = Depends(require_roles("owner", "admin")),
    db: Session = Depends(get_db),
):
    member = (
        db.query(models.Membership)
        .options(joinedload(models.Membership.user))
        .filter(models.Membership.id == membership_id, models.Membership.organization_id == context.organization.id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=404, detail="Team member not found.")
    if member.user_id == context.user.id or member.role == "owner":
        raise HTTPException(status_code=400, detail="You cannot change the owner role or your own role.")
    if context.membership.role == "admin" and member.role == "admin":
        raise HTTPException(status_code=403, detail="Only the owner can manage another admin.")
    if context.membership.role == "admin" and changes.role == "admin":
        raise HTTPException(status_code=403, detail="Only the owner can promote an admin.")
    member.role = changes.role
    db.commit()
    db.refresh(member)
    return member


@router.delete("/members/{membership_id}", response_model=schemas.MemberView)
def suspend_member(
    membership_id: int,
    context: AuthContext = Depends(require_roles("owner", "admin")),
    db: Session = Depends(get_db),
):
    member = (
        db.query(models.Membership)
        .options(joinedload(models.Membership.user))
        .filter(models.Membership.id == membership_id, models.Membership.organization_id == context.organization.id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=404, detail="Team member not found.")
    if member.user_id == context.user.id or member.role == "owner":
        raise HTTPException(status_code=400, detail="You cannot remove yourself or the workspace owner.")
    if context.membership.role == "admin" and member.role == "admin":
        raise HTTPException(status_code=403, detail="Only the owner can remove another admin.")
    member.is_active = False
    db.commit()
    db.refresh(member)
    return member


@router.post("/invitations", status_code=status.HTTP_201_CREATED)
def create_invitation(
    payload: schemas.InvitationCreate,
    background_tasks: BackgroundTasks,
    context: AuthContext = Depends(require_roles("owner", "admin")),
    db: Session = Depends(get_db),
):
    invitation_limiter.check(str(context.organization.id))
    email = normalized_email(payload.email)
    if payload.role == "admin" and context.membership.role != "owner":
        raise HTTPException(status_code=403, detail="Only the owner can invite an admin.")
    existing_user = db.query(models.User).filter(models.User.email == email).first()
    if existing_user:
        existing_membership = (
            db.query(models.Membership)
            .filter(models.Membership.user_id == existing_user.id, models.Membership.organization_id == context.organization.id)
            .first()
        )
        if existing_membership and existing_membership.is_active:
            raise HTTPException(status_code=409, detail="This person already has access to the workspace.")

    db.query(models.Invitation).filter(
        models.Invitation.organization_id == context.organization.id,
        models.Invitation.email == email,
        models.Invitation.accepted_at.is_(None),
    ).delete(synchronize_session=False)

    token = secrets.token_urlsafe(32)
    invitation = models.Invitation(
        organization_id=context.organization.id,
        email=email,
        role=payload.role,
        token_hash=invite_digest(token),
        created_by_id=context.user.id,
        expires_at=models.utc_now() + timedelta(days=7),
    )
    db.add(invitation)
    db.commit()
    db.refresh(invitation)

    # Trigger SMTP email asynchronously if configured
    invite_url = _frontend_token_link("invite", token)
    background_tasks.add_task(
        send_invitation_email,
        to=email,
        inviter_name=context.user.full_name,
        org_name=context.organization.name,
        invite_link=invite_url,
    )

    return {"id": invitation.id, "email": email, "role": invitation.role, "token": token, "expires_at": invitation.expires_at}


@router.get("/invitations", response_model=list[schemas.InvitationView])
def list_invitations(context: AuthContext = Depends(require_roles("owner", "admin")), db: Session = Depends(get_db)):
    now = models.utc_now()
    rows = (
        db.query(models.Invitation)
        .filter(
            models.Invitation.organization_id == context.organization.id,
            models.Invitation.accepted_at.is_(None),
        )
        .order_by(models.Invitation.created_at.desc())
        .all()
    )
    active = []
    for inv in rows:
        exp = inv.expires_at.replace(tzinfo=timezone.utc) if inv.expires_at.tzinfo is None else inv.expires_at.astimezone(timezone.utc)
        if exp > now:
            active.append(inv)
    return active


@router.delete("/invitations/{invitation_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_invitation(
    invitation_id: int,
    context: AuthContext = Depends(require_roles("owner", "admin")),
    db: Session = Depends(get_db),
):
    invitation = (
        db.query(models.Invitation)
        .filter(models.Invitation.id == invitation_id, models.Invitation.organization_id == context.organization.id)
        .first()
    )
    if not invitation:
        raise HTTPException(status_code=404, detail="Invitation not found.")
    db.delete(invitation)
    db.commit()
