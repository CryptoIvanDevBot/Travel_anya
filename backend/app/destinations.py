from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import delete, select

from .auth import Current, Db
from .db import now
from .live import announce
from .models import Budget, Comment, Destination, Favorite, History, Photo, Rating, User, Workspace
from .places import legacy_places
from .schemas import Card, CommentInput, EditedCard, Flag, Version, Vote

router = APIRouter()
criteria = ("desire", "appeal", "affordability", "logistics")

def destination(db, member, identifier, *, deleted=False, lock=False):
    query = select(Destination).where(
        Destination.id == str(identifier), Destination.workspace_id == member.workspace_id,
        Destination.deleted == deleted,
    )
    row = db.scalar(query.with_for_update() if lock else query)
    if not row:
        raise HTTPException(404, "Направление не найдено")
    return row

def record(db, member, row, action, changes=None):
    db.add(History(workspace_id=member.workspace_id, destination_id=row.id, author_id=member.user_id,
                   action=action, changes=changes or {}))

def commit(db, member):
    db.commit()
    announce(member.workspace_id)

def money(amount):
    return str(amount.quantize(Decimal("0.01")))

def units_for(people, days):
    return {"person": people, "group": 1, "day_person": days * people,
            "day_group": days, "night": max(0, days - 1), "trip": 1}

def scaled_estimate(item, days):
    count = max(0, days - 1) if item.details.get("estimate_period") == "night" else days
    divisor = item.details.get("estimate_source_days") or 1
    return tuple((Decimal(item.details[key]) * count / divisor).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                 for key in ("daily_minimum", "daily_maximum"))

def budget_payload(row, card=None):
    payload = {"category": row.category, "minimum": str(row.minimum), "maximum": str(row.maximum),
               "currency": row.currency, "unit": row.unit, "actual": row.actual, **row.details}
    if card is not None and not row.actual:
        days = card["days"] or 0
        factor = Decimal(units_for(card["people"], days)[row.unit]) / card["people"]
        if row.details.get("daily_minimum") is not None:
            low, high = scaled_estimate(row, days)
        else:
            low, high = row.minimum * factor, row.maximum * factor
        payload.update(minimum=money(low), maximum=money(high), unit="person")
    return payload

def totals(items, card, rates, actual=False):
    people, days = card["people"], card["days"]
    units = units_for(people, days or 0)
    missing = set()
    low = high = Decimal("0")
    categories = defaultdict(lambda: Decimal("0"))
    missing_days = False
    actual_rub = card.get("journal", {}).get("actual_rub") if actual else None
    if not actual:
        planned = [item for item in items if not item.actual]
        overrides = [item for item in planned if item.category == "trip_total" and
                     Decimal(item.details.get("daily_maximum") or item.maximum) > 0]
        items = overrides or [item for item in planned if item.category != "trip_total"]
    if actual_rub is not None:
        low = high = Decimal(actual_rub)
        items = []
    for item in items:
        if item.actual != actual:
            continue
        rate = 1 if item.currency == "RUB" else rates.get(item.currency, {}).get("value")
        if rate is None:
            missing.add(item.currency)
            continue
        if item.details.get("daily_minimum") is not None:
            if days is None:
                missing_days = True
                continue
            minimum, maximum = scaled_estimate(item, days)
            factor = people * Decimal(str(rate))
        else:
            minimum, maximum = item.minimum, item.maximum
            factor = units[item.unit] * Decimal(str(rate))
        low += minimum * factor
        high += maximum * factor
        categories[item.category] += (minimum + maximum) * factor / 2
    mean = (low + high) / 2
    return {"min": money(low), "max": money(high), "mean": money(mean),
            "person": money(mean / people), "person_min": money(low / people), "person_max": money(high / people),
            "day": money(mean / days) if days else None, "missing": sorted(missing), "missing_days": missing_days,
            "categories": {key: money(value) for key, value in categories.items()},
            "person_categories": {key: money(value / people) for key, value in categories.items()}}

def photo_payload(photo):
    url = f"/api/v1/photos/{photo.id}"
    return {"id": photo.id, "url": photo.url or url, "thumb": photo.url or f"{url}?thumb=true",
            "caption": photo.caption, "external": bool(photo.url)}

def destination_title(row, selected_countries, selected_cities):
    label = ", ".join(item["name"] for item in selected_cities or selected_countries)
    return label or row.name or "Без направления"

def views(db, member, rows):
    if not rows:
        return []
    ids = [row.id for row in rows]
    authors = dict(db.execute(select(User.id, User.name).where(User.id.in_({row.author_id for row in rows}))).all())
    budget, photos, ratings = defaultdict(list), defaultdict(list), defaultdict(list)
    for item in db.scalars(select(Budget).where(Budget.destination_id.in_(ids)).order_by(Budget.position)):
        budget[item.destination_id].append(item)
    for item in db.scalars(select(Photo).where(Photo.destination_id.in_(ids)).order_by(Photo.position)):
        photos[item.destination_id].append(photo_payload(item))
    for vote, name in db.execute(select(Rating, User.name).join(User, User.id == Rating.user_id).where(Rating.destination_id.in_(ids))):
        ratings[vote.destination_id].append({"user": vote.user_id, "name": name, **{key: getattr(vote, key) for key in criteria}})
    favorites = set(db.scalars(select(Favorite.destination_id).where(Favorite.destination_id.in_(ids), Favorite.user_id == member.user_id)))
    rates = db.get(Workspace, member.workspace_id).settings.get("rates", {})
    results = []
    for row in rows:
        votes = ratings[row.id]
        wishes = [v["desire"] for v in votes]
        score = round(sum(vote[key] for vote in votes for key in criteria) / (len(votes) * len(criteria)), 1) if votes else None
        pictures = photos[row.id]
        selected_countries, selected_cities = legacy_places(row.details, row.country)
        cover = row.details["cover"]
        image = pictures[0]["thumb"] if pictures and not (cover and row.details.get("cover_override")) else cover
        results.append({
            **row.details, "name": row.name, "country": row.country,
            "title": destination_title(row, selected_countries, selected_cities), "countries": selected_countries, "cities": selected_cities,
            "status": "visited" if row.status == "visited" else "idea",
            "id": row.id, "version": row.version, "author": authors[row.author_id], "author_id": row.author_id,
            "created": row.created, "updated": row.updated, "deleted": row.deleted,
            "budget": [budget_payload(item, row.details) for item in budget[row.id]],
            "totals": totals(budget[row.id], row.details, rates),
            "actual_totals": totals(budget[row.id], row.details, rates, actual=True),
            "photos": pictures, "image": image,
            "ratings": votes, "score": score,
            "mutual": len(wishes) >= 2 and min(wishes) >= 8,
            "difference": max(wishes) - min(wishes) if len(wishes) >= 2 else None,
            "favorite": row.id in favorites,
        })
    return results

def write_card(db, member, card, row=None, action="created"):
    fields = card.model_dump(mode="json", exclude={"budget", "version"})
    columns = {key: fields.pop(key) for key in ("name", "country", "status")}
    changes = {}
    if row:
        previous = {**row.details, "name": row.name, "country": row.country, "status": row.status,
                    "budget": [budget_payload(item) for item in db.scalars(select(Budget).where(Budget.destination_id == row.id).order_by(Budget.position))]}
        proposed = {**fields, **columns, "budget": [item.model_dump(mode="json") for item in card.budget]}
        changes = {key: {"before": previous.get(key), "after": value} for key, value in proposed.items() if previous.get(key) != value}
        for key, value in columns.items():
            setattr(row, key, value)
        row.details = fields
        row.updated = now()
        db.flush()
        db.execute(delete(Budget).where(Budget.destination_id == row.id))
    else:
        row = Destination(workspace_id=member.workspace_id, author_id=member.user_id, details=fields, **columns)
        db.add(row)
        db.flush()
    for pos, entry in enumerate(card.budget):
        db.add(Budget(destination_id=row.id, position=pos, category=entry.category, minimum=entry.minimum,
                      maximum=entry.maximum, currency=entry.currency, unit=entry.unit, actual=entry.actual,
                      details=entry.model_dump(mode="json", include={"notes", "source", "checked", "daily_minimum", "daily_maximum", "estimate_period", "estimate_source_days"})))
    record(db, member, row, action, changes)
    return row

@router.get("/destinations")
def list_destinations(
    member: Current, db: Db, q: Annotated[str, Query(max_length=150)] = "", country: str = "", status: str = "",
    month: Annotated[int | None, Query(ge=1, le=12)] = None, season: str = "", minimum: Annotated[Decimal | None, Query(ge=0, le=10**14)] = None,
    maximum: Annotated[Decimal | None, Query(ge=0, le=10**14)] = None,
    days: Annotated[int | None, Query(ge=1, le=365)] = None, kind: str = "",
    score: Annotated[float | None, Query(ge=0, le=10)] = None,
    author: str = "", tag: str = "", favorite: bool = False, trash: bool = False, sort: str = "created",
    limit: Annotated[int, Query(ge=1, le=100)] = 24, offset: Annotated[int, Query(ge=0)] = 0,
):
    rows = db.scalars(select(Destination).where(Destination.workspace_id == member.workspace_id, Destination.deleted == trash)).all()
    entries = views(db, member, rows)
    seasons = {"winter": [11, 0, 1], "spring": [2, 3, 4], "summer": [5, 6, 7], "autumn": [8, 9, 10]}
    def matches(item):
        places = [place["name"] for place in [*item["countries"], *item["cities"]]]
        countries = {place["name"].casefold() for place in item["countries"]}
        countries.update(place["country"].casefold() for place in item["cities"] if place["country"])
        text = " ".join([item["title"], item["name"], item["summary"], item["description"], *places, *item["tags"]]).casefold()
        amount = Decimal(item["totals"]["person"])
        planned = any(not entry["actual"] for entry in item["budget"]) and not item["totals"]["missing"] and not item["totals"]["missing_days"]
        return (
            q.casefold().strip() in text and (not country or country.casefold() in countries)
            and (not status or item["status"] == status) and (month is None or item["seasons"][month - 1]["quality"] in {"good", "okay"})
            and (not season or any(item["seasons"][index]["quality"] == "good" for index in seasons.get(season, [])))
            and (minimum is None or planned and amount >= minimum) and (maximum is None or planned and amount <= maximum)
            and (days is None or item["days"] is not None and item["days"] <= days) and (not kind or kind.casefold() in [value.casefold() for value in item["types"]])
            and (score is None or item["score"] is not None and item["score"] >= score)
            and (not author or author in {item["author_id"], item["author"]})
            and (not tag or tag.casefold() in [value.casefold() for value in item["tags"]])
            and (not favorite or item["favorite"])
        )

    entries = [item for item in entries if matches(item)]
    keys = {"name": lambda d: d["title"].casefold(), "budget": lambda d: (
        not any(item["actual"] is False for item in d["budget"]) or bool(d["totals"]["missing"]) or d["totals"]["missing_days"], Decimal(d["totals"]["person"])),
        "score": lambda d: d["score"] if d["score"] is not None else -1,
        "priority": lambda d: (d["priority"], d["score"] or -1),
        "updated": lambda d: d["updated"], "created": lambda d: d["created"]}
    entries.sort(key=lambda d: d["id"])
    entries.sort(key=keys.get(sort, keys["created"]), reverse=sort not in {"name", "budget"})
    return {"items": entries[offset:offset + limit], "total": len(entries)}

@router.post("/destinations", status_code=201)
def create(data: Card, member: Current, db: Db):
    row = write_card(db, member, data)
    commit(db, member)
    return views(db, member, [row])[0]

@router.get("/destinations/{identifier}")
def detail(identifier: UUID, member: Current, db: Db):
    return views(db, member, [destination(db, member, identifier)])[0]

def check_version(row, version):
    if row.version != version:
        raise HTTPException(409, "Карточка изменилась. Загрузите свежую версию и проверьте свои правки.")

@router.put("/destinations/{identifier}")
def edit(identifier: UUID, data: EditedCard, member: Current, db: Db):
    row = destination(db, member, identifier)
    check_version(row, data.version)
    write_card(db, member, data, row, "edited")
    commit(db, member)
    return views(db, member, [row])[0]

def trash_card(identifier: UUID, data: Version, member: Current, db: Db, restore: bool = False):
    row = destination(db, member, identifier, deleted=restore)
    check_version(row, data.version)
    row.deleted = not restore
    row.updated = now()
    record(db, member, row, "restored" if restore else "deleted")
    commit(db, member)
    return {"version": row.version}

@router.delete("/destinations/{identifier}")
def remove(identifier: UUID, data: Version, member: Current, db: Db):
    return trash_card(identifier, data, member, db)

@router.post("/destinations/{identifier}/restore")
def restore(identifier: UUID, data: Version, member: Current, db: Db):
    return trash_card(identifier, data, member, db, restore=True)

@router.put("/destinations/{identifier}/favorite")
def favorite(identifier: UUID, data: Flag, member: Current, db: Db):
    row = destination(db, member, identifier, lock=True)
    old = db.get(Favorite, (row.id, member.user_id))
    if data.value and not old:
        db.add(Favorite(destination_id=row.id, user_id=member.user_id))
    elif not data.value and old:
        db.delete(old)
    commit(db, member)
    return {"favorite": data.value}

@router.put("/destinations/{identifier}/rating")
def rating(identifier: UUID, data: Vote, member: Current, db: Db):
    row = destination(db, member, identifier, lock=True)
    vote = db.get(Rating, (row.id, member.user_id))
    before = {key: getattr(vote, key) for key in criteria} if vote else None
    if not vote:
        vote = Rating(destination_id=row.id, user_id=member.user_id)
        db.add(vote)
    for key, value in data.model_dump().items():
        setattr(vote, key, value)
    record(db, member, row, "rated", {"rating": {"before": before, "after": data.model_dump()}})
    commit(db, member)
    return views(db, member, [row])[0]

def comment_payload(item, name):
    return {"id": item.id, "author_id": item.author_id, "author": name, "text": item.text,
            "created": item.created, "updated": item.updated}

@router.get("/destinations/{identifier}/comments")
def comments(identifier: UUID, member: Current, db: Db, offset: Annotated[int, Query(ge=0)] = 0):
    row = destination(db, member, identifier)
    query = select(Comment, User.name).join(User, User.id == Comment.author_id).where(Comment.destination_id == row.id)
    return [comment_payload(item, name) for item, name in db.execute(query.order_by(Comment.created.desc()).offset(offset).limit(100))]

@router.post("/destinations/{identifier}/comments", status_code=201)
def comment(identifier: UUID, data: CommentInput, member: Current, db: Db):
    row = destination(db, member, identifier, lock=True)
    timestamp = now()
    item = Comment(destination_id=row.id, author_id=member.user_id, text=data.text, created=timestamp, updated=timestamp)
    db.add(item)
    record(db, member, row, "commented")
    commit(db, member)
    return comment_payload(item, db.get(User, member.user_id).name)

@router.put("/destinations/{identifier}/comments/{comment_id}")
def edit_comment(identifier: UUID, comment_id: UUID, data: CommentInput, member: Current, db: Db):
    row = destination(db, member, identifier, lock=True)
    item = db.get(Comment, str(comment_id))
    if not item or item.destination_id != row.id or item.author_id != member.user_id:
        raise HTTPException(404, "Комментарий не найден")
    record(db, member, row, "comment_edited", {"text": {"before": item.text, "after": data.text}})
    item.text, item.updated = data.text, now()
    commit(db, member)
    return comment_payload(item, db.get(User, member.user_id).name)

@router.get("/history")
def history(member: Current, db: Db, card: UUID | None = None, offset: Annotated[int, Query(ge=0)] = 0):
    query = select(History, User.name, Destination).join(User, User.id == History.author_id).join(
        Destination, Destination.id == History.destination_id).where(History.workspace_id == member.workspace_id)
    if card:
        query = query.where(History.destination_id == str(card))
    return [{"id": event.id, "destination": event.destination_id, "name": destination_title(row, *legacy_places(row.details, row.country)), "author": author,
             "action": event.action, "changes": event.changes, "created": event.created}
            for event, author, row in db.execute(query.order_by(History.created.desc()).offset(offset).limit(60))]
