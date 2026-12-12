import json
import logging
from datetime import datetime
from decimal import Decimal
from xml.etree import ElementTree

import httpx
from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from .auth import Current, Db
from .destinations import commit
from .models import Member, User, Workspace
from .schemas import Rate, Settings

router = APIRouter()
logger = logging.getLogger(__name__)

def download_rates(url):
    with httpx.stream("GET", url, timeout=6) as response:
        response.raise_for_status()
        payload = bytearray()
        for chunk in response.iter_bytes():
            payload.extend(chunk)
            if len(payload) > 250_000:
                raise ValueError("Exchange-rate response exceeds size limit")
    return payload

def rate_per_unit(value, nominal, date):
    return Rate(value=(Decimal(value) / Decimal(nominal)).quantize(Decimal("0.00000001")),
                date=date).model_dump(mode="json")

class RatesXmlTree(ElementTree.TreeBuilder):
    def doctype(self, name, pubid, system):
        raise ValueError("Unexpected XML document type")

def parse_cbr_rates(payload):
    root = ElementTree.fromstring(payload, parser=ElementTree.XMLParser(target=RatesXmlTree()))
    if root.tag != "ValCurs":
        raise ValueError("Unexpected exchange-rate XML")
    date = datetime.strptime(root.attrib["Date"], "%d.%m.%Y").date()
    return {
        item.findtext("CharCode"): rate_per_unit(item.findtext("Value", "").replace(",", "."), item.findtext("Nominal"), date)
        for item in root.findall("Valute")
    }

def parse_mirror_rates(payload):
    data = json.loads(payload, parse_float=Decimal)
    return {code: rate_per_unit(item["Value"], item["Nominal"], data["Date"][:10])
            for code, item in data["Valute"].items()}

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
    for url, parse in (
        ("https://www.cbr.ru/scripts/XML_daily.asp", parse_cbr_rates),
        ("https://www.cbr-xml-daily.ru/daily_json.js", parse_mirror_rates),
    ):
        try:
            result = parse(download_rates(url))
            if not result:
                raise ValueError("Empty exchange-rate list")
            return result
        except httpx.HTTPStatusError as error:
            logger.warning("Exchange rates from %s returned HTTP %s", url, error.response.status_code)
        except httpx.RequestError as error:
            logger.warning("Could not connect to %s (%s): %s", url, type(error).__name__, error)
        except (ElementTree.ParseError, KeyError, AttributeError, TypeError, ValueError, ArithmeticError) as error:
            logger.warning("Could not load exchange rates from %s (%s)", url, type(error).__name__)
    raise HTTPException(503, "Источники курсов ЦБ сейчас недоступны. Курсы можно ввести вручную.")
