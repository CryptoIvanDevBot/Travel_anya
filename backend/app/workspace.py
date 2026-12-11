import httpx
from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from .auth import Current, Db
from .destinations import commit
from .models import Member, User, Workspace
from .schemas import Rate, Settings

router = APIRouter()

@router.get("/workspaces/current")
def workspace(member: Current, db: Db):
    return [{"id": uid, "name": name, "role": role}
            for uid, name, role in db.execute(select(User.id, User.name, Member.role).join(Member, User.id == Member.user_id)
                                             .where(Member.workspace_id == member.workspace_id))]

@router.get("/settings")
def settings(member: Current, db: Db):
    return db.get(Workspace, member.workspace_id).settings

@router.put("/settings")
def update(data: Settings, member: Current, db: Db):
    if member.role != "owner":
        raise HTTPException(403, "Общие настройки меняет владелец")
    space = db.get(Workspace, member.workspace_id)
    space.name = data.name
    space.settings = data.model_dump(mode="json")
    commit(db, member)
    return space.settings

@router.get("/settings/rates")
def rates(member: Current):
    try:
        with httpx.stream("GET", "https://www.cbr-xml-daily.ru/daily_json.js", timeout=8) as response:
            response.raise_for_status()
            payload = bytearray()
            for chunk in response.iter_bytes():
                payload.extend(chunk)
                if len(payload) > 250_000:
                    raise ValueError
        import json
        from decimal import Decimal
        data = json.loads(payload, parse_float=Decimal)
        return {code: Rate(value=(Decimal(item["Value"]) / item["Nominal"]).quantize(Decimal("0.00000001")),
                           date=data["Date"][:10]).model_dump(mode="json")
                for code, item in data["Valute"].items()}
    except (httpx.HTTPError, KeyError, ValueError, ArithmeticError):
        raise HTTPException(503, "Источник курсов недоступен. Курсы можно ввести вручную.") from None
