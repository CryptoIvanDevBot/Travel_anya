from datetime import datetime
from decimal import Decimal

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, ForeignKey, Integer, Numeric, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column as col

from .db import Base, now, uid

ID = Uuid(as_uuid=False)
TIME = DateTime(timezone=True)

class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    login: Mapped[str] = col(String(64), unique=True)
    email: Mapped[str | None] = col(String(254), unique=True)
    password: Mapped[str] = col(Text)
    name: Mapped[str] = col(String(100))
    avatar: Mapped[str] = col(Text, default="")

class Workspace(Base):
    __tablename__ = "workspaces"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    name: Mapped[str] = col(String(100))
    settings: Mapped[dict] = col(JSON, default=dict)

class Member(Base):
    __tablename__ = "workspace_members"
    workspace_id: Mapped[str] = col(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = col(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str] = col(String(12))
    __table_args__ = (CheckConstraint("role IN ('owner', 'member')"),)

class Invite(Base):
    __tablename__ = "workspace_invitations"
    digest: Mapped[str] = col(String(64), primary_key=True)
    workspace_id: Mapped[str] = col(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    expires: Mapped[datetime] = col(TIME)
    used: Mapped[bool] = col(Boolean, default=False)

class Refresh(Base):
    __tablename__ = "refresh_tokens"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    digest: Mapped[str] = col(String(64), unique=True)
    user_id: Mapped[str] = col(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires: Mapped[datetime] = col(TIME)

class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    key: Mapped[str] = col(String(64), primary_key=True)
    count: Mapped[int] = col(Integer)
    since: Mapped[datetime] = col(TIME, index=True)

class Destination(Base):
    __tablename__ = "destinations"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    workspace_id: Mapped[str] = col(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[str] = col(ForeignKey("users.id"))
    name: Mapped[str] = col(String(150))
    country: Mapped[str] = col(String(100))
    status: Mapped[str] = col(String(20), index=True)
    details: Mapped[dict] = col(JSON)
    version: Mapped[int] = col(Integer, nullable=False, default=1)
    created: Mapped[datetime] = col(TIME, default=now)
    updated: Mapped[datetime] = col(TIME, default=now)
    deleted: Mapped[bool] = col(Boolean, default=False)
    __mapper_args__ = {"version_id_col": version}
    __table_args__ = (CheckConstraint("status IN ('idea','wanted','priority','planning','booked','visited','later')"),)

class Budget(Base):
    __tablename__ = "budget_items"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    destination_id: Mapped[str] = col(ForeignKey("destinations.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = col(Integer)
    category: Mapped[str] = col(String(24))
    minimum: Mapped[Decimal] = col(Numeric(16, 2))
    maximum: Mapped[Decimal] = col(Numeric(16, 2))
    currency: Mapped[str] = col(String(3))
    unit: Mapped[str] = col(String(20))
    actual: Mapped[bool] = col(Boolean)
    details: Mapped[dict] = col(JSON)
    __table_args__ = (CheckConstraint("minimum >= 0 AND maximum >= minimum"),)

class Rating(Base):
    __tablename__ = "destination_ratings"
    destination_id: Mapped[str] = col(ForeignKey("destinations.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = col(ForeignKey("users.id"), primary_key=True)
    desire: Mapped[int] = col(Integer)
    appeal: Mapped[int] = col(Integer)
    affordability: Mapped[int] = col(Integer)
    logistics: Mapped[int] = col(Integer)
    __table_args__ = tuple(CheckConstraint(f"{key} BETWEEN 1 AND 10") for key in ("desire", "appeal", "affordability", "logistics"))

class Favorite(Base):
    __tablename__ = "destination_favorites"
    destination_id: Mapped[str] = col(ForeignKey("destinations.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = col(ForeignKey("users.id"), primary_key=True)

class Comment(Base):
    __tablename__ = "destination_comments"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    destination_id: Mapped[str] = col(ForeignKey("destinations.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[str] = col(ForeignKey("users.id"))
    text: Mapped[str] = col(Text)
    created: Mapped[datetime] = col(TIME, default=now)
    updated: Mapped[datetime] = col(TIME, default=now)

class Photo(Base):
    __tablename__ = "destination_photos"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    destination_id: Mapped[str] = col(ForeignKey("destinations.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = col(Integer)
    url: Mapped[str | None] = col(Text)
    caption: Mapped[str] = col(String(200), default="")

class History(Base):
    __tablename__ = "destination_history"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    workspace_id: Mapped[str] = col(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    destination_id: Mapped[str] = col(ForeignKey("destinations.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[str] = col(ForeignKey("users.id"))
    action: Mapped[str] = col(String(30))
    changes: Mapped[dict] = col(JSON)
    created: Mapped[datetime] = col(TIME, default=now, index=True)

class AIRequest(Base):
    __tablename__ = "ai_generation_logs"
    id: Mapped[str] = col(ID, primary_key=True, default=uid)
    workspace_id: Mapped[str] = col(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    created: Mapped[datetime] = col(TIME, default=now, index=True)
