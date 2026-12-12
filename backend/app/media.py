import os
from io import BytesIO
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select

from .auth import Current, Db
from .db import now, uid
from .destinations import commit, destination, photo_payload, record
from .models import Destination, Photo
from .schemas import ExternalPhoto, PhotoOrder

router = APIRouter()
directory = Path(os.environ.get("UPLOAD_DIR", "/data/photos"))
max_bytes = int(os.environ.get("MAX_UPLOAD_SIZE_MB", "15")) * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 32_000_000

def photo_rows(db, row):
    return db.scalars(select(Photo).where(Photo.destination_id == row.id).order_by(Photo.position)).all()

def paths(identifier):
    return directory / f"{identifier}.webp", directory / f"{identifier}.thumb.webp"

def optimize(file, identifier):
    raw = file.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise HTTPException(413, "Фотография превышает допустимый размер")
    try:
        with Image.open(BytesIO(raw)) as original:
            if original.format not in {"JPEG", "PNG", "WEBP"} or original.width * original.height > Image.MAX_IMAGE_PIXELS:
                raise ValueError
            picture = ImageOps.exif_transpose(original).convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError):
        raise HTTPException(415, "Поддерживаются JPEG, PNG и WebP. Для HEIC сначала сохраните фото как JPEG.") from None
    directory.mkdir(parents=True, exist_ok=True)
    for path, size in zip(paths(identifier), (2000, 480), strict=True):
        picture.thumbnail((size, size))
        with path.open("xb") as output:
            picture.save(output, "WEBP", quality=83)

def limit(existing, extra):
    if len(existing) + extra > 60:
        raise HTTPException(422, "Можно добавить до 60 фотографий на направление")

@router.post("/destinations/{identifier}/photos", status_code=201)
def upload(identifier: UUID, member: Current, db: Db, files: list[UploadFile] = File(...)):
    if not 1 <= len(files) <= 8:
        raise HTTPException(422, "Загрузите от одной до восьми фотографий за раз")
    row = destination(db, member, identifier, lock=True)
    existing = photo_rows(db, row)
    limit(existing, len(files))
    start = max((photo.position for photo in existing), default=-1) + 1
    added = []
    try:
        for index, file in enumerate(files):
            photo = Photo(id=uid(), destination_id=row.id, position=start + index)
            added.append(photo)
            optimize(file.file, photo.id)
            db.add(photo)
        record(db, member, row, "photos", {"added": [item.id for item in added]})
        db.commit()
    except Exception:
        for photo in added:
            for path in paths(photo.id):
                path.unlink(missing_ok=True)
        raise
    from .live import announce
    announce(member.workspace_id)
    return [photo_payload(photo) for photo in added]

@router.post("/destinations/{identifier}/photos/link", status_code=201)
def link(identifier: UUID, data: ExternalPhoto, member: Current, db: Db):
    row = destination(db, member, identifier, lock=True)
    existing = photo_rows(db, row)
    limit(existing, 1)
    pos = max((photo.position for photo in existing), default=-1) + 1
    photo = Photo(id=uid(), destination_id=row.id, position=pos, **data.model_dump())
    db.add(photo)
    record(db, member, row, "photos", {"added": [photo.id]})
    commit(db, member)
    return photo_payload(photo)

@router.put("/destinations/{identifier}/photos/order")
def order(identifier: UUID, data: PhotoOrder, member: Current, db: Db):
    row = destination(db, member, identifier, lock=True)
    existing = {photo.id: photo for photo in photo_rows(db, row)}
    if set(existing) != set(data.ids) or len(existing) != len(data.ids):
        raise HTTPException(409, "Список фотографий изменился")
    for pos, photo_id in enumerate(data.ids):
        existing[photo_id].position = pos
    if data.use_as_cover and data.ids and row.details.get("cover_override"):
        row.details = {**row.details, "cover_override": False}
        row.updated = now()
    record(db, member, row, "photos", {"order": {"before": list(existing), "after": data.ids}})
    commit(db, member)
    return [photo_payload(existing[key]) for key in data.ids]

@router.delete("/destinations/{identifier}/photos/{photo_id}", status_code=204)
def remove(identifier: UUID, photo_id: UUID, member: Current, db: Db):
    row = destination(db, member, identifier, lock=True)
    photo = db.get(Photo, str(photo_id))
    if not photo or photo.destination_id != row.id:
        raise HTTPException(404, "Фотография не найдена")
    db.delete(photo)
    record(db, member, row, "photos", {"removed": [photo.id]})
    commit(db, member)
    if not photo.url:
        for path in paths(photo.id):
            path.unlink(missing_ok=True)

@router.get("/photos/{identifier}")
def get(identifier: UUID, member: Current, db: Db, thumb: bool = False):
    photo = db.scalar(select(Photo).join(Destination, Destination.id == Photo.destination_id).where(
        Photo.id == str(identifier), Destination.workspace_id == member.workspace_id, Destination.deleted.is_(False),
    ))
    if not photo or photo.url:
        raise HTTPException(404, "Фотография не найдена")
    path = paths(photo.id)[int(thumb)]
    if not path.is_file():
        raise HTTPException(404, "Файл фотографии не найден")
    return FileResponse(path, media_type="image/webp")
