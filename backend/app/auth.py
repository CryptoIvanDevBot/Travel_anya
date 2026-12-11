import hashlib
import hmac
import os
import secrets
from datetime import timedelta
from typing import Annotated

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, func, or_, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DB

from .db import database, now
from .models import Invite, LoginAttempt, Member, Refresh, User, Workspace
from .schemas import Login, PasswordChange, Profile, Register, Settings

router = APIRouter()
Db = Annotated[DB, Depends(database)]
key = os.environ.get("APP_SECRET", "")
setup_token = os.environ.get("SETUP_TOKEN", "")
origin = os.environ.get("APP_ORIGIN", "").rstrip("/")
secure = origin.startswith("https://")
if len(key) < 48 or len(setup_token) < 32 or not (secure or os.environ.get("APP_ENV") == "test" and origin.startswith("http://127.0.0.1:")):
    raise RuntimeError("Настройте APP_SECRET, SETUP_TOKEN и HTTPS APP_ORIGIN")
if key == setup_token or len(set(key)) < 12 or len(set(setup_token)) < 12:
    raise RuntimeError("Сгенерируйте независимые секреты через scripts/init.sh")

if os.environ.get("PREVIEW_DEMO") == "true" and os.environ.get("APP_ENV") not in {"test", "preview"}:
    raise RuntimeError("PREVIEW_DEMO разрешён только в изолированной среде предпросмотра")

hasher = PasswordHasher(time_cost=3, memory_cost=32768, parallelism=2)
dummy_hash = hasher.hash(secrets.token_urlsafe(32))
ACCESS = 900
REFRESH = 30 * 86400
access_cookie = "__Host-ona_access" if secure else "ona_access"
refresh_cookie = "__Host-ona_refresh" if secure else "ona_refresh"

def digest(value: str):
    return hashlib.sha256(value.encode()).hexdigest()

def verifies(stored: str, password: str):
    try:
        return hasher.verify(stored, password)
    except VerificationError:
        return False

def member_for(db, user_id):
    return db.scalar(select(Member).where(Member.user_id == user_id).order_by(Member.workspace_id).limit(1))

def authenticate(db, token):
    try:
        payload = jwt.decode(token or "", key, algorithms=["HS256"], options={"require": ["exp", "sub", "sid"]})
        session = db.get(Refresh, payload["sid"])
        if session and session.user_id == payload["sub"] and session.expires > now():
            return member_for(db, session.user_id)
    except (jwt.PyJWTError, ValueError):
        return None
    return None

def current(request: Request, db: Db):
    member = authenticate(db, request.cookies.get(access_cookie))
    if not member:
        raise HTTPException(401, "Войдите в аккаунт")
    return member

Current = Annotated[Member, Depends(current)]

def identity(db, member):
    user = db.get(User, member.user_id)
    workspace = db.get(Workspace, member.workspace_id)
    return {
        "id": user.id, "name": user.name, "login": user.login, "avatar": user.avatar,
        "role": member.role, "workspace": workspace.name,
    }

def issue(db, user_id, response):
    secret = secrets.token_urlsafe(48)
    session = Refresh(digest=digest(secret), user_id=user_id, expires=now() + timedelta(seconds=REFRESH))
    db.add(session)
    db.commit()
    token = jwt.encode({"sub": user_id, "sid": session.id, "exp": now() + timedelta(seconds=ACCESS)}, key, algorithm="HS256")
    for name, value, duration in [(access_cookie, token, ACCESS), (refresh_cookie, secret, REFRESH)]:
        response.set_cookie(name, value, max_age=duration, httponly=True, secure=secure, samesite="strict", path="/")

def rate_limit(db, request):
    peer = request.headers.get("x-adventure-client", request.client.host if request.client else "unknown")
    bucket = digest(peer)
    boundary = now() - timedelta(minutes=10)
    db.execute(delete(LoginAttempt).where(LoginAttempt.since < boundary))
    stmt = insert(LoginAttempt).values(key=bucket, count=1, since=now())
    count = db.scalar(stmt.on_conflict_do_update(
        index_elements=[LoginAttempt.key], set_={"count": LoginAttempt.count + 1},
    ).returning(LoginAttempt.count))
    db.commit()
    if count > 12:
        raise HTTPException(429, "Слишком много попыток. Попробуйте через 10 минут.")

@router.get("/auth/setup")
def setup(db: Db):
    return {"first": not db.scalar(select(func.count(User.id))), "preview": os.environ.get("PREVIEW_DEMO") == "true"}

@router.post("/auth/register", status_code=201)
def register(data: Register, response: Response, request: Request, db: Db):
    rate_limit(db, request)
    if db.bind.dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(187281)"))
    first = not db.scalar(select(func.count(User.id)))
    if first:
        if not hmac.compare_digest(data.setup.encode(), setup_token.encode()):
            raise HTTPException(403, "Введите код первоначальной настройки")
        workspace = Workspace(name="Наши путешествия", settings=Settings().model_dump(mode="json"))
        db.add(workspace)
        db.flush()
        workspace_id = workspace.id
    else:
        invitation = db.get(Invite, digest(data.invite), with_for_update=True)
        if not invitation or invitation.used or invitation.expires <= now():
            raise HTTPException(403, "Нужно действующее приглашение")
        invitation.used = True
        workspace_id = invitation.workspace_id
    user = User(login=data.login.lower(), email=data.email.lower() or None, name=data.name, password=hasher.hash(data.password))
    db.add(user)
    try:
        db.flush()
        member = Member(workspace_id=workspace_id, user_id=user.id, role="owner" if first else "member")
        db.add(member)
        issue(db, user.id, response)
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Логин или электронная почта уже заняты") from None
    return identity(db, member)

@router.post("/auth/login")
def login(data: Login, response: Response, request: Request, db: Db):
    rate_limit(db, request)
    value = data.login.lower()
    user = db.scalar(select(User).where(or_(User.login == value, User.email == value)))
    valid = verifies(user.password if user else dummy_hash, data.password)
    if not user or not valid:
        raise HTTPException(401, "Неверный логин или пароль")
    issue(db, user.id, response)
    return identity(db, member_for(db, user.id))

@router.post("/auth/refresh")
def refresh(request: Request, response: Response, db: Db):
    secret = request.cookies.get(refresh_cookie)
    if not secret:
        raise HTTPException(401, "Сессия истекла")
    session = db.scalar(select(Refresh).where(Refresh.digest == digest(secret)).with_for_update())
    if not session or session.expires <= now():
        raise HTTPException(401, "Сессия истекла")
    user_id = session.user_id
    db.delete(session)
    issue(db, user_id, response)
    return identity(db, member_for(db, user_id))

@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: Db):
    secret = request.cookies.get(refresh_cookie)
    if secret:
        db.execute(delete(Refresh).where(Refresh.digest == digest(secret)))
        db.commit()
    for name in (access_cookie, refresh_cookie):
        response.delete_cookie(name, httponly=True, secure=secure, samesite="strict", path="/")

@router.get("/users/me")
def me(member: Current, db: Db):
    return identity(db, member)

@router.put("/users/me")
def profile(data: Profile, member: Current, db: Db):
    user = db.get(User, member.user_id)
    user.name, user.avatar = data.name, data.avatar
    db.commit()
    return identity(db, member)

@router.put("/auth/password")
def password(data: PasswordChange, response: Response, request: Request, member: Current, db: Db):
    rate_limit(db, request)
    user = db.get(User, member.user_id, with_for_update=True)
    if not verifies(user.password, data.current):
        raise HTTPException(400, "Текущий пароль неверен")
    user.password = hasher.hash(data.password)
    db.execute(delete(Refresh).where(Refresh.user_id == user.id))
    issue(db, user.id, response)
    return {"ok": True}

@router.post("/invitations", status_code=201)
def invite(member: Current, db: Db):
    if member.role != "owner":
        raise HTTPException(403, "Приглашения создаёт владелец")
    token = secrets.token_urlsafe(32)
    expires = now() + timedelta(days=3)
    db.add(Invite(digest=digest(token), workspace_id=member.workspace_id, expires=expires))
    db.commit()
    return {"code": token, "expires": expires, "url": f"{origin}/login#invite={token}"}

@router.post("/auth/preview")
def preview(response: Response, request: Request, db: Db):
    if os.environ.get("PREVIEW_DEMO") != "true":
        raise HTTPException(404, "Предпросмотр отключён")
    from .cli import DEMO_LOGIN
    rate_limit(db, request)
    user = db.scalar(select(User).where(User.login == DEMO_LOGIN))
    if not user:
        raise HTTPException(503, "Демо ещё не подготовлено")
    issue(db, user.id, response)
    return identity(db, member_for(db, user.id))
