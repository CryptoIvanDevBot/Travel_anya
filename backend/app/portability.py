import csv
import json
import shutil
import tempfile
from io import StringIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import APIRouter, HTTPException
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse, Response
from sqlalchemy import select
from starlette.background import BackgroundTask

from .auth import Current, Db
from .db import uid
from .destinations import comments, commit, history, views, write_card
from .media import paths, photo_rows
from .models import Destination, Photo, Workspace
from .schemas import Card, ImportBundle

router = APIRouter()

def snapshot(db, member):
    rows = db.scalars(select(Destination).where(Destination.workspace_id == member.workspace_id, Destination.deleted.is_(False))).all()
    return rows, views(db, member, rows)

def bundle(db, rows, cards):
    return {"version": 1, "destinations": [
        {"card": {key: value for key, value in card.items() if key in Card.model_fields},
         "photos": [{"id": None if item.url else item.id, "url": item.url, "caption": item.caption}
                    for item in photo_rows(db, row)]}
        for row, card in zip(rows, cards, strict=True)
    ]}

def csv_value(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value

def attachment(content, media_type, name):
    return Response(content, media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{name}"'})

@router.get("/export/{kind}")
def export(kind: str, member: Current, db: Db):
    if kind not in {"json", "destinations", "budget", "zip"}:
        raise HTTPException(404, "Формат экспорта не найден")
    rows, cards = snapshot(db, member)
    if kind == "json":
        return attachment(json.dumps(bundle(db, rows, cards), ensure_ascii=False, indent=2), "application/json", "adventure.json")
    if kind in {"destinations", "budget"}:
        buffer = StringIO()
        out = csv.writer(buffer)
        if kind == "destinations":
            out.writerow(["Направление", "Страна", "Статус", "Дней", "Общий бюджет (RUB)"])
            for item in cards:
                amount = item["totals"]["mean"] if not item["totals"]["missing"] and any(not entry["actual"] for entry in item["budget"]) else ""
                out.writerow(map(csv_value, [item["title"], ", ".join(place["name"] for place in item["countries"]), item["status"], item["days"], amount]))
        else:
            out.writerow(["Направление", "Категория", "Минимум", "Максимум", "Валюта", "Единица", "Факт", "Комментарий", "Источник", "Дата"])
            for item in cards:
                for entry in item["budget"]:
                    values = [entry[key] for key in ("category","minimum","maximum","currency","unit","actual","notes","source","checked")]
                    out.writerow(map(csv_value, [item["title"], *values]))
        return attachment("\ufeff" + buffer.getvalue(), "text/csv", f"{kind}.csv")
    temp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
    path = Path(temp.name)
    temp.close()
    try:
        with ZipFile(path, "w", ZIP_DEFLATED) as archive:
            archive.writestr("adventure.json", json.dumps(bundle(db, rows, cards), ensure_ascii=False, indent=2))
            activity = []
            for card in cards:
                entries = []
                for offset in range(0, 1_000_000, 100):
                    page = comments(card["id"], member, db, offset)
                    entries.extend(page)
                    if len(page) < 100:
                        break
                activity.append({"destination": card["id"], "name": card["title"], "ratings": card["ratings"],
                                 "comments": entries, "favorite": card["favorite"]})
            events = []
            for offset in range(0, 1_000_000, 60):
                page = history(member, db, None, offset)
                events.extend(page)
                if len(page) < 60:
                    break
            extra = {"settings": db.get(Workspace, member.workspace_id).settings, "activity": activity, "history": events}
            archive.writestr("activity.json", json.dumps(jsonable_encoder(extra), ensure_ascii=False, indent=2))
            for row in rows:
                for photo in photo_rows(db, row):
                    if not photo.url:
                        for file in paths(photo.id):
                            if file.is_file():
                                archive.write(file, f"photos/{file.name}")
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return FileResponse(path, media_type="application/zip", filename="adventure-data.zip", background=BackgroundTask(path.unlink, missing_ok=True))

@router.post("/import", status_code=201)
def import_cards(data: ImportBundle, member: Current, db: Db):
    created, skipped, copies = [], 0, []
    try:
        for entry in data.destinations:
            row = write_card(db, member, entry.card, action="imported")
            created.append(row.id)
            for position, source in enumerate(entry.photos):
                photo = Photo(id=uid(), destination_id=row.id, position=position, url=source.url, caption=source.caption)
                if source.id:
                    original = db.scalar(select(Photo).join(Destination, Destination.id == Photo.destination_id)
                                         .where(Photo.id == source.id, Destination.workspace_id == member.workspace_id))
                    if not original or not all(path.is_file() for path in paths(original.id)):
                        skipped += 1
                        continue
                    for old, new in zip(paths(original.id), paths(photo.id), strict=True):
                        copies.append(new)
                        shutil.copyfile(old, new)
                db.add(photo)
        commit(db, member)
    except Exception:
        for copy in copies:
            copy.unlink(missing_ok=True)
        raise
    return {"created": created, "skipped_photos": skipped}
