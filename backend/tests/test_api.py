import io
import json
import os
import secrets
from datetime import timedelta
from zipfile import ZipFile

import httpx
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select, text

if not os.environ.get("DATABASE_URL", "").endswith("/adventure_backend_test"):
    pytest.skip("Требуется отдельная БД adventure_backend_test", allow_module_level=True)

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("APP_ORIGIN", "http://127.0.0.1:18082")
os.environ.setdefault("APP_SECRET", secrets.token_hex(48))
os.environ.setdefault("SETUP_TOKEN", secrets.token_hex(32))

from app import ai, media, places, workspace
from app.auth import hasher, origin, refresh_cookie, setup_token
from app.db import Session
from app.main import app
from app.models import Member, User, Workspace
from app.schemas import Settings

prefix = "/api/v1"

def client():
    return TestClient(app, base_url=origin, headers={"Origin": origin})

def register(session, login, **extra):
    return session.post(prefix + "/auth/register", json={
        "login": login, "name": login.title(), "password": "test-password-only", **extra,
    })

@pytest.fixture(scope="session", autouse=True)
def migrated_database():
    command.upgrade(Config("alembic.ini"), "head")
    with Session() as db:
        assert db.scalar(text("select version_num from alembic_version")) == "0001"

@pytest.fixture
def pair(tmp_path, monkeypatch):
    monkeypatch.setattr(media, "directory", tmp_path)
    with Session() as db:
        db.execute(text("TRUNCATE users, workspaces, login_attempts CASCADE"))
        db.commit()
    with client() as owner, client() as partner:
        assert register(owner,"owner",setup=setup_token).status_code == 201
        code=owner.post(prefix+"/invitations").json()["code"]
        assert register(partner,"partner",invite=code).status_code == 201
        yield owner,partner

def test_auth_rotation_csrf_and_invites(pair):
    owner,partner=pair
    assert partner.post(prefix+"/invitations").status_code == 403
    assert register(client(),"stranger").status_code == 403
    code=owner.post(prefix+"/invitations").json()["code"]
    assert register(client(),"third",invite=code).status_code == 201
    assert register(client(),"fourth",invite=code).status_code == 403
    assert owner.post(prefix+"/auth/logout",headers={"Origin":"https://other.invalid"}).status_code == 403
    previous=owner.cookies[refresh_cookie]
    refreshed=owner.post(prefix+"/auth/refresh")
    assert refreshed.status_code==200
    assert owner.cookies[refresh_cookie]!=previous
    with client() as stale:
        stale.cookies.set(refresh_cookie,previous)
        assert stale.post(prefix+"/auth/refresh").status_code==401
    assert owner.post(prefix+"/auth/logout").status_code == 204
    assert owner.get(prefix+"/users/me").status_code == 401
    assert owner.post(prefix+"/auth/login",json={"login":"owner","password":"test-password-only"}).status_code==200

def test_card_budget_filters_and_workspace_isolation(pair):
    owner,partner=pair
    card={"name":"Япония","country":"Япония","days":4,"people":2,"tags":["Храмы"],"budget":[
        {"category":"stay","minimum":"100","maximum":"150","unit":"night"},
        {"category":"food","minimum":"10","maximum":"20","unit":"day_person"},
        {"category":"flights","minimum":"50","maximum":"50","actual":True},
    ]}
    result=owner.post(prefix+"/destinations",json=card)
    assert result.status_code==201,result.text
    data=result.json()
    assert data["totals"]["min"]=="380.00"
    assert data["totals"]["max"]=="610.00"
    assert data["totals"]["mean"]=="495.00"
    assert data["actual_totals"]["mean"]=="50.00"
    path=f"{prefix}/destinations/{data['id']}"
    assert partner.get(path).status_code==200
    assert partner.get(prefix+"/destinations",params={"q":"храмы","maximum":250,"minimum":200}).json()["total"]==1
    assert partner.get(prefix+"/destinations",params={"maximum":200}).json()["total"]==0
    assert owner.put(path,json={**card,"version":1,"name":"Киото"}).status_code==200
    assert partner.put(path,json={**card,"version":1}).status_code==409
    vote={"desire":7,"appeal":7,"affordability":5,"logistics":5}
    assert partner.put(path+"/rating",json=vote).json()["score"]==6
    ratings=owner.put(path+"/rating",json=dict.fromkeys(vote,3)).json()
    assert ratings["score"]==4.5
    assert ratings["difference"]==4
    note=partner.post(path+"/comments",json={"text":"Поехали?"}).json()
    assert note["created"]==note["updated"]
    assert owner.put(path+f"/comments/{note['id']}",json={"text":"чужой"}).status_code==404
    assert partner.put(path+f"/comments/{note['id']}",json={"text":"Поехали летом?"}).status_code==200
    assert owner.get(path+"/comments").json()[0]["text"]=="Поехали летом?"
    with Session() as db:
        other=User(name="Другой",login="other",password=hasher.hash("another-password"))
        space=Workspace(name="Другое пространство",settings=Settings().model_dump(mode="json"))
        db.add_all([other,space]);db.flush()
        db.add(Member(user_id=other.id,workspace_id=space.id,role="owner"));db.commit()
    with client() as outsider:
        assert outsider.post(prefix+"/auth/login",json={"login":"other","password":"another-password"}).status_code==200
        assert outsider.get(path).status_code==404
        assert outsider.get(prefix+"/destinations").json()["total"]==0
        assert outsider.get(prefix+"/history").json()==[]
    assert owner.request("DELETE",path,json={"version":2}).status_code==200
    assert partner.get(path).status_code==404
    assert owner.post(path+"/restore",json={"version":3}).status_code==200
    assert len(owner.get(prefix+"/history").json())>=7

def test_upload_export_import(pair):
    owner,partner=pair
    data=owner.post(prefix+"/destinations",json={"name":"Фототест"}).json()
    path=f"{prefix}/destinations/{data['id']}"
    stream=io.BytesIO()
    Image.new("RGB",(640,640),"green").save(stream,"PNG")
    files=[("files",("image.png",stream.getvalue(),"image/png"))]
    uploaded=owner.post(path+"/photos",files=files)
    assert uploaded.status_code==201, uploaded.text
    photo=uploaded.json()[0]
    assert partner.get(photo["url"]).headers["content-type"]=="image/webp"
    thumbnail=partner.get(photo["thumb"])
    assert Image.open(io.BytesIO(thumbnail.content)).size==(480,480)
    assert owner.post(path+"/photos",files={"files":("file.png",b"<html>","image/png")}).status_code==415
    exported=owner.get(prefix+"/export/json").json()
    assert exported["version"]==1
    assert owner.post(prefix+"/import",json={**exported,"version":43}).status_code==422
    imported=owner.post(prefix+"/import",json=exported)
    assert imported.status_code==201 and len(imported.json()["created"])==1
    with ZipFile(io.BytesIO(owner.get(prefix+"/export/zip").content)) as archive:
        assert {"adventure.json","activity.json"}.issubset(archive.namelist())
        assert len([name for name in archive.namelist() if name.endswith(".webp")])==4
    assert owner.get(prefix+"/export/budget").status_code==200

def test_ai_preview_disabled_mock_and_errors(pair,monkeypatch):
    owner,_=pair
    assert owner.post(prefix+"/ai",json={"name":"Мадейра"}).status_code==503
    class Mock:
        available=True
        def generate(self,prompt):
            assert "Фуншал" in prompt
            return json.dumps({"summary":"Справочный черновик","transport":{"visa":"Проверить","sources":["https://source.example"]}})
    monkeypatch.setattr(ai,"provider",Mock)
    request = {"cities": ["Фуншал"], "section": "overview"}
    result=owner.post(prefix+"/ai",json=request).json()["draft"]
    assert result == {"summary": "Справочный черновик"}
    assert owner.get(prefix+"/destinations").json()["total"]==0
    monkeypatch.setattr(Mock,"generate",lambda *_:"invalid JSON")
    assert owner.post(prefix+"/ai",json=request).status_code==502
    monkeypatch.setenv("AI_DAILY_REQUEST_LIMIT","2")
    assert owner.post(prefix+"/ai",json=request).status_code==429

def test_simultaneous_edit_returns_conflict(pair):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    owner,partner=pair
    card=owner.post(prefix+"/destinations",json={"name":"Проверка версии"}).json()
    path=f"{prefix}/destinations/{card['id']}"
    ready=Barrier(2)
    def edit(session,name):
        ready.wait(timeout=5)
        return session.put(path,json={"name":name,"version":card["version"]}).status_code
    with ThreadPoolExecutor(2) as workers:
        first=workers.submit(edit,owner,"Правка первого")
        second=workers.submit(edit,partner,"Правка второго")
        codes=sorted((first.result(timeout=10),second.result(timeout=10)))
    assert codes==[200,409]
    assert owner.get(path).json()["version"]==2

def test_openrouter_partial_draft(pair, monkeypatch):
    owner, _ = pair
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("AI_PROVIDER", "openai-compatible")
    monkeypatch.setenv("AI_BASE_URL", "https://openrouter.ai/api/v1")
    monkeypatch.setenv("AI_MODEL", "openai/gpt-4o-mini")
    monkeypatch.setenv("AI_API_KEY", "fixture-key")
    article = "https://source.example/funchal"
    old_article = "https://source.example/old-fares"
    transit_article = "https://source.example/transit"
    undated_article = "https://source.example/meals"
    unused_article = "https://source.example/unused"
    current = (ai.now().date() - timedelta(days=140)).isoformat()
    old = (ai.now().date() - timedelta(days=370)).isoformat()
    food = "Питание — 5 000 ₽ в день на человека."
    stay = "В гостинице номер для 2 гостей стоит 100 EUR за ночь."
    flights = "Перелёт Москва — Фуншал туда и обратно стоит 30 000 RUB на человека."
    transit = "Местный транспорт — 700 RUB на человека в день."
    trip_total = "Общий бюджет поездки на 7 дней — 70 001 RUB на человека."
    def offer(category, amount, quote, basis, **extra):
        return {"category": category, "minimum": amount, "maximum": amount, "currency": "RUB",
                "basis": basis, "source": article, "source_date": current, "quote": quote} | extra
    draft = {
        "summary": "Остров с маршрутами по левадам.",
        "season_plan": {"notes": "Конфликт оценок", "high": [6], "low": [6], "sources": [article]},
        "transport": {"local": ["Автобусы", "Такси"], "visa": "Проверьте правила въезда",
                      "sources": [{"url": article + "#transport"}, "https://made-up.example"]},
        "attractions": [{"name": "Пику-ду-Ариейру", "lat": 32.7, "website": "placeholder", "source": article}],
        "budget": [
            offer("food", "5000", food, "day_person"),
            offer("stay", "100", stay, "night_room", currency="EUR", room_travelers=2),
            offer("flights", "30000", flights, "round_trip_person"),
            offer("trip_total", "70001", trip_total, "multi_day_person", source_days=7),
            offer("transport", "100", stay, "night_room", currency="EUR", room_travelers=2),
            offer("transport", "700", transit, "day_person", source=old_article, source_date=old),
            offer("visa", "2500", "Виза стоит 2500 RUB за поездку.", "trip_person"),
        ],
    }

    def completion(url, payload, headers):
        assert url == "https://openrouter.ai/api/v1/chat/completions"
        assert payload["stream"] is False
        assert payload["response_format"] == {"type": "json_object"}
        assert payload["plugins"][0]["engine"] == "exa"
        assert payload["plugins"][0]["max_results"] == 10
        assert current[:4] in payload["messages"][0]["content"]
        assert headers["Authorization"] == "Bearer fixture-key"
        content = "```json\n" + json.dumps({"draft": draft}, ensure_ascii=False) + "\n```"
        return {"choices": [{"finish_reason": "stop", "message": {
            "content": [{"type": "text", "text": content}],
            "annotations": [
                {"type": "url_citation", "url_citation": {
                        "url": article, "title": f"Источник {current}", "content": f"{food} {stay} {flights} {trip_total}"}},
                {"type": "url_citation", "url_citation": {
                    "url": old_article, "title": "Старый тариф", "published_date": old, "content": transit}},
                {"type": "url_citation", "url_citation": {"url": transit_article, "title": "Городской транспорт"}},
                {"type": "url_citation", "url_citation": {"url": undated_article, "title": "Питание",
                    "snippet": "Питание <b>— 1,5 тыс. рублей</b> в день на чел."}},
                {"type": "url_citation", "url_citation": {"url": unused_article, "title": "Нерелевантная статья"}},
            ],
        }}]}

    monkeypatch.setattr(ai, "request_json", completion)
    result = owner.post(prefix+"/ai", json={"cities": ["Фуншал"], "days": 10})
    assert result.status_code == 200
    output = result.json()
    assert output["skipped"] == ["season_plan"]
    assert set(output["draft"]) == {"summary", "attractions", "transport", "budget", "links"}
    assert output["draft"]["transport"]["verify_visa"]
    assert output["draft"]["transport"]["sources"] == [article]
    assert output["draft"]["transport"]["local"] == "Автобусы; Такси"
    assert output["draft"]["links"][0]["url"] == article
    assert len(output["draft"]["links"]) == 1
    assert output["draft"]["links"][0]["category"] == "article"
    assert output["draft"]["attractions"][0]["website"] == ""
    assert "lat" not in output["draft"]["attractions"][0]
    estimates = {item["category"]: item for item in output["draft"]["budget"]}
    assert set(estimates) == {"food", "stay", "flights", "trip_total"}
    assert estimates["food"]["minimum"] == "50000"
    assert estimates["food"]["unit"] == "person"
    assert estimates["food"]["checked"] == current
    assert food in estimates["food"]["notes"]
    assert estimates["stay"]["minimum"] == "450.00"
    assert estimates["stay"]["estimate_period"] == "night"
    assert estimates["trip_total"]["minimum"] == "100001.43"
    assert estimates["trip_total"]["estimate_source_days"] == 7
    assert "transport" in output["missing_budget"] and "visa" in output["missing_budget"]
    assert "flights" not in output["missing_budget"]

    draft["budget"] = [offer("transport", "100", stay, "night_room", currency="EUR", room_travelers=2),
                       offer("trip_total", "70001", trip_total, "multi_day_person", source_days=8)]
    result = owner.post(prefix+"/ai", json={"cities": ["Фуншал"], "section": "budget"})
    assert result.status_code == 200
    assert result.json()["draft"] == {} and result.json()["sources"] == []
    assert "transport" in result.json()["missing_budget"]

    draft["transport"]["sources"] = ["https://made-up.example"]
    result = owner.post(prefix+"/ai", json={"cities": ["Фуншал"], "days": 10}).json()
    assert result["draft"]["transport"]["local"] == "Автобусы; Такси"
    assert result["draft"]["transport"]["visa"] == ""
    assert not result["draft"]["transport"]["sources"]

    # The Exa response may contain only a URL or omit the publication date for an active tariff.
    transport = offer("transport", "35", "Проездной на день — 35 юаней.", "day_person",
                      source=transit_article+"?utm_source=provider#fares", source_date=None, currency="CNY")
    undated_meals = offer("food", "1500", "Питание – 1,5 тыс. рублей в день на чел.", "day_person",
                          source=undated_article, source_date=None)
    del transport["maximum"]
    draft["budget"] = [transport, undated_meals]
    result = owner.post(prefix+"/ai", json={"cities": ["Фуншал"], "section": "budget", "days": 10}).json()
    estimates = {row["category"]: row for row in result["draft"]["budget"]}
    assert estimates["transport"]["minimum"] == estimates["transport"]["maximum"] == "350"
    assert estimates["transport"]["source"] == transit_article
    assert "Предварительная оценка ИИ" in estimates["transport"]["notes"]
    assert estimates["transport"].get("checked") is None
    assert estimates["food"]["minimum"] == "15000"
    assert "Дата источника не подтверждена" in estimates["food"]["notes"]
    assert {link["url"] for link in result["draft"]["links"]} == {transit_article, undated_article}

    draft["budget"] = [{**undated_meals, "source": transit_article}, undated_meals]
    result = owner.post(prefix+"/ai", json={"cities": ["Фуншал"], "section": "budget", "days": 10}).json()
    assert result["draft"]["budget"][0]["source"] == undated_article


def test_budget_can_offer_unverified_ranges_without_search_prices(pair, monkeypatch):
    owner, _ = pair
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("AI_PROVIDER", "openai-compatible")
    monkeypatch.setenv("AI_BASE_URL", "https://openrouter.ai/api/v1")
    monkeypatch.setenv("AI_MODEL", "openai/gpt-4o-mini")
    calls = []

    def completion(url, payload, headers):
        calls.append(payload)
        assert "budget_estimates" in payload["messages"][0]["content"]
        estimates = [
            {"category":"stay", "minimum":120, "maximum":180, "currency":"CNY", "basis":"night_person"},
            {"category":"food", "minimum":80, "maximum":120, "currency":"CNY", "basis":"day_person"},
            {"category":"flights", "minimum":2000, "maximum":3000, "currency":"CNY", "basis":"round_trip_person"},
            {"category":"transport", "minimum":20, "maximum":30, "currency":"CNY", "basis":"night_person"},
            {"category":"trip_total", "minimum":4300, "maximum":7000, "currency":"CNY", "basis":"day_person"},
        ]
        return {"choices":[{"finish_reason":"stop","message":{
            "content":json.dumps({"days":7,"budget":[],"budget_estimates":estimates}),
            "annotations":[{"url_citation":{"url":"https://example.org/guide","title":"Путеводитель"}}],
        }}]}

    monkeypatch.setattr(ai, "request_json", completion)
    result = owner.post(prefix+"/ai", json={"section":"budget","cities":["Пекин"]})
    assert result.status_code == 200
    response = result.json()
    assert response["draft"] == {"days":7} and response["sources"] == []
    assert len(calls) == 1
    rows = {row["category"]: row for row in response["budget_estimates"]}
    assert set(rows) == {"stay", "food", "flights"}
    assert rows["stay"]["minimum"] == "720" and rows["stay"]["estimate_period"] == "night"
    assert rows["food"]["minimum"] == "560" and rows["food"]["daily_minimum"] == "80"
    assert rows["flights"]["minimum"] == "2000" and rows["flights"]["daily_minimum"] is None
    assert all(not row["source"] and row["checked"] is None and "Ориентир ИИ" in row["notes"] for row in rows.values())


def test_exchange_rates_use_bank_of_russia_with_mirror_fallback(pair, monkeypatch):
    owner, _ = pair
    primary = "https://www.cbr.ru/scripts/XML_daily.asp"
    mirror = "https://www.cbr-xml-daily.ru/daily_json.js"
    calls = []
    xml = ('<?xml version="1.0" encoding="windows-1251"?>'
           '<ValCurs Date="12.12.2026"><Valute><CharCode>JPY</CharCode><Name>Японская иена</Name>'
           '<Value>51,2500</Value><Nominal>100</Nominal></Valute></ValCurs>').encode("windows-1251")
    backup = b'{"Date":"2026-12-11T11:30:00+03:00","Valute":{"JPY":{"Value":51.32,"Nominal":100}}}'
    payloads = {primary: xml, mirror: backup}

    def download(url):
        calls.append(url)
        if url not in payloads:
            raise httpx.ConnectError("Test connection unavailable")
        return payloads[url]

    monkeypatch.setattr(workspace, "download_rates", download)
    response = owner.get(prefix+"/settings/rates")
    assert response.status_code == 200
    assert response.json() == {"JPY":{"value":"0.51250000", "date":"2026-12-12"}}
    assert calls == [primary]

    del payloads[primary]
    calls.clear()
    response = owner.get(prefix+"/settings/rates")
    assert response.status_code == 200
    assert response.json() == {"JPY":{"value":"0.51320000", "date":"2026-12-11"}}
    assert calls == [primary, mirror]

    del payloads[mirror]
    response = owner.get(prefix+"/settings/rates")
    assert response.status_code == 503


def test_ai_route_suggestions(pair, monkeypatch):
    owner, _ = pair
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("AI_PROVIDER", "openai-compatible")
    monkeypatch.setenv("AI_BASE_URL", "https://openrouter.ai/api/v1")
    monkeypatch.setenv("AI_MODEL", "openai/gpt-4o-mini")

    def completion(url, payload, headers):
        assert "plugins" not in payload
        assert "без Шанхая" in payload["messages"][0]["content"]
        routes = [{"title": "Север Китая", "cities": ["Пекин", "Сиань"], "days": 7, "description": "Переезд поездом."},
                  {"title": "Повтор", "cities": ["Пекин", "Пекин"], "days": 7, "description": "Некорректно."}]
        return {"choices": [{"finish_reason": "stop", "message": {"content": json.dumps({"routes": routes})}}]}

    monkeypatch.setattr(ai, "request_json", completion)
    payload = {"countries": ["Китай"], "preferences": "без Шанхая", "section": "routes"}
    result = owner.post(prefix+"/ai", json=payload)
    assert result.status_code == 200
    routes = result.json()["draft"]["routes"]
    assert len(routes) == 1 and routes[0]["cities"] == ["Пекин", "Сиань"]
    assert owner.post(prefix+"/ai", json={**payload, "cities": ["Пекин"]}).status_code == 422


def test_country_cover_skips_flag(pair, monkeypatch):
    owner, _ = pair

    def public_json(url, params):
        assert url == places.commons_api
        assert params["generator"] == "search"
        assert '"Featured pictures of China"' in params["gsrsearch"]
        info = {"mime": "image/jpeg", "width": 1800, "height": 1100,
                "thumburl": "https://upload.wikimedia.org/example.jpg",
                "descriptionurl": "https://commons.wikimedia.org/wiki/File:Great_Wall.jpg",
                "extmetadata": {"Artist": {"value": "Photographer"}, "LicenseShortName": {"value": "CC BY-SA 4.0"}}}
        return {"query": {"pages": [
            {"title": "File:Flag of China.jpg", "imageinfo": [dict(info, thumburl="https://upload.wikimedia.org/flag.jpg")], "index": 1},
            {"title": "File:Great Wall landscape.jpg", "imageinfo": [info], "index": 2},
            {"title": "File:China mountain landscape.jpg", "imageinfo": [
                dict(info, thumburl="https://upload.wikimedia.org/mountain.jpg")], "index": 3},
        ]}}

    monkeypatch.setattr(places, "public_json", public_json)
    places.wikimedia_cover.cache_clear()
    try:
        result = owner.post(prefix+"/places/cover?country_only=true", json={"name": "Китай", "code": "CN"})
        assert result.status_code == 200
        assert result.json()["cover"] == "https://upload.wikimedia.org/example.jpg"
        assert result.json()["cover_credit"]["author"] == "Photographer"
        alternate = owner.post(prefix+"/places/cover", params={"country_only": "true", "exclude": result.json()["cover"]},
                               json={"name": "Китай", "code": "CN"})
        assert alternate.status_code == 200
        assert alternate.json()["cover"] == "https://upload.wikimedia.org/mountain.jpg"
    finally:
        places.wikimedia_cover.cache_clear()

def test_spot_photos_return_image_credits(pair, monkeypatch):
    owner, _ = pair
    credit = places.Credit(author="Photographer", license="CC BY", source="https://commons.wikimedia.org/wiki/File:Wall.jpg")
    monkeypatch.setattr(places, "wikimedia_cover", lambda name, country: {
        "cover":"https://upload.wikimedia.org/wall.jpg", "cover_credit":credit,
    } if (name, country) == ("Великая Китайская стена", "Китай") else None)
    places.spot_photo.cache_clear()
    try:
        result = owner.post(prefix+"/places/spot-photos",
                            json={"names":["Великая Китайская стена","Неизвестное место"], "country":"Китай"})
        assert result.status_code == 200
        assert set(result.json()) == {"Великая Китайская стена"}
        assert result.json()["Великая Китайская стена"]["photo_credit"]["license"] == "CC BY"
    finally:
        places.spot_photo.cache_clear()


def test_same_name_cities_keep_admin_areas_and_coordinates(pair, monkeypatch):
    owner, _ = pair

    def public_json(url, params):
        assert params["name"] == "Спрингфилд"
        return {"results": [
            {"id": 1, "name": "Спрингфилд", "feature_code": "PPLA", "country_code": "US",
             "admin1": "Иллинойс", "admin2": "Сангамон", "admin3": "Спрингфилд", "latitude": 39.8, "longitude": -89.6},
            {"id": 2, "name": "Спрингфилд", "feature_code": "PPL", "country_code": "US",
             "admin1": "Массачусетс", "admin2": "Хампден", "latitude": 42.1, "longitude": -72.6},
        ]}

    monkeypatch.setattr(places, "public_json", public_json)
    places.search_cities.cache_clear()
    try:
        response = owner.get(prefix+"/places/cities", params={"q": "Спрингфилд"})
        assert response.status_code == 200
        west, east = response.json()
        assert (west["id"], west["admin_areas"], west["lat"]) == ("1", ["Иллинойс", "Сангамон"], 39.8)
        assert (east["id"], east["admin_areas"], east["lat"]) == ("2", ["Массачусетс", "Хампден"], 42.1)
        card = owner.post(prefix+"/destinations", json={"cities": [east]})
        assert card.status_code == 201 and card.json()["cities"] == [east]
    finally:
        places.search_cities.cache_clear()


def test_kamchatka_peninsula_is_suggested_before_homonyms(pair, monkeypatch):
    owner, _ = pair
    homonym = places.Place(id="553818", name="Камчатка", code="RU", country="Россия",
                           admin_areas=["Коми"], lat=63.71667, lon=58.11667)
    monkeypatch.setattr(places, "search_cities", lambda query, code: [homonym] if not code else [])
    response = owner.get(prefix+"/places/cities", params={"q": "Камчатка", "country": "RU"})
    assert response.status_code == 200
    peninsula, other = response.json()
    assert peninsula["name"] == "Камчатка (полуостров)"
    assert peninsula["code"] == "RU" and peninsula["admin_areas"] == ["Камчатский край"]
    assert (peninsula["lat"], peninsula["lon"]) == (57, 160)
    assert other["id"] == homonym.id
    assert owner.get(prefix+"/places/cities", params={"q": "Камчатка", "country": "BY"}).json() == []

    def offline(query, code):
        raise ValueError("Provider offline")

    monkeypatch.setattr(places, "search_cities", offline)
    response = owner.get(prefix+"/places/cities", params={"q": "  Полуостров Камчатка  "})
    assert response.status_code == 200 and response.json() == [peninsula]


def test_empty_card_locations_and_day_based_budget(pair):
    owner, partner = pair
    blank = owner.post(prefix + "/destinations", json={})
    assert blank.status_code == 201
    empty = blank.json()
    assert empty["title"] == "Без направления" and empty["status"] == "idea"
    assert empty["days"] is None and empty["countries"] == [] and empty["cities"] == []

    countries = [{"name": "Португалия", "code": "PT", "lat": 39.5, "lon": -8}]
    cities = [{"name": "Лиссабон", "code": "PT", "country": "Португалия", "lat": 38.7, "lon": -9.1},
              {"name": "Порту", "code": "PT", "country": "Португалия", "lat": 41.1, "lon": -8.6}]
    data = {"countries": countries, "cities": cities, "days": 10, "people": 2, "status": "visited",
            "journal": {"actual_rub": "120000.50"},
            "budget": [
                {"category": "food", "minimum": 0, "maximum": 0, "unit": "person", "daily_minimum": 5000, "daily_maximum": 5000},
                {"category": "flights", "minimum": 10000, "maximum": 10000, "unit": "person"},
                {"category": "stay", "minimum": 15000, "maximum": 15000, "unit": "person"},
            ]}
    path = prefix + "/destinations/" + empty["id"]
    result = owner.put(path, json={**data, "version": empty["version"]})
    assert result.status_code == 200, result.text
    card = result.json()
    assert card["title"] == "Лиссабон, Порту"
    assert card["totals"]["person_categories"] == {"food": "50000.00", "flights": "10000.00", "stay": "15000.00"}
    assert card["actual_totals"]["mean"] == "120000.50"
    updated = partner.put(path, json={**data, "days": 5, "version": card["version"]}).json()
    assert updated["totals"]["person_categories"] == {"food": "25000.00", "flights": "10000.00", "stay": "15000.00"}
    assert updated["budget"][0]["minimum"] == "25000.00"
    budget = [*data["budget"], {"category": "trip_total", "minimum": 0, "maximum": 0, "currency": "USD", "unit": "person"}]
    zero = partner.put(path, json={**data, "budget": budget, "version": updated["version"]}).json()
    assert zero["totals"]["person"] == "75000.00" and zero["totals"]["missing"] == []
    budget[-1] = {"category": "trip_total", "minimum": 0, "maximum": 0, "unit": "person",
                  "daily_minimum": 70001, "daily_maximum": 70001, "estimate_source_days": 7}
    budget[0]["currency"] = "EUR"
    override = partner.put(path, json={**data, "days": 10, "budget": budget, "version": zero["version"]}).json()
    assert override["totals"]["person_categories"] == {"trip_total": "100001.43"}
    assert override["budget"][-1]["minimum"] == "100001.43" and override["totals"]["missing"] == []
    resized = partner.put(path, json={**data, "days": 5, "budget": budget, "version": override["version"]}).json()
    assert resized["totals"]["person"] == "50000.71"
    assert partner.get(prefix+"/destinations",params={"q":"Порту","country":"Португалия"}).json()["total"] == 1


def test_season_plan_requires_cited_articles_and_distinct_months(pair, monkeypatch):
    owner, _ = pair
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("AI_PROVIDER", "openai-compatible")
    monkeypatch.setenv("AI_BASE_URL", "https://openrouter.ai/api/v1")
    monkeypatch.setenv("AI_MODEL", "openai/gpt-4o-mini")
    source = "https://example.org/thailand"
    plan = {"high": [11,12,1,2,3], "low": [5,6,7,8,9,10], "shoulder": [4],
            "notes": "На Андаманском побережье зимой море спокойнее, а летом действует муссон.",
            "sources": [source+"#seasons", "https://example.org/unknown"]}

    def completion(url, payload, headers):
        assert "Таиланд" in payload["messages"][0]["content"]
        assert "пляжный" in payload["messages"][0]["content"]
        assert payload["plugins"][0]["engine"] == "exa"
        return {"choices":[{"finish_reason":"stop","message":{
            "content":json.dumps({"season_plan":plan}),
            "annotations":[{"url_citation":{"url":source,"title":"Сезон на курортах"}}],
        }}]}

    monkeypatch.setattr(ai, "request_json", completion)
    payload = {"section":"seasons", "countries":["Таиланд"], "kind":"пляжный"}
    result = owner.post(prefix+"/ai", json=payload).json()
    assert result["season_plan"] == {**plan, "sources":[source]}
    assert result["draft"]["links"][0]["url"] == source
    requests = []

    def combined_completion(url, payload, headers):
        requests.append(payload)
        assert "budget_categories" in payload["messages"][0]["content"]
        assert "сезонности" in payload["plugins"][0]["search_prompt"]
        response = completion(url, payload, headers)
        message = response["choices"][0]["message"]
        message["content"] = json.dumps({
            "season_plan": plan, "days": 14, "summary": "Не переносить",
            "budget_estimates": [
                {"category":"food", "minimum":120, "maximum":180, "currency":"THB", "basis":"day_person"},
                {"category":"stay", "minimum":800, "maximum":1500, "currency":"THB", "basis":"night_person"},
            ],
        })
        return response

    monkeypatch.setattr(ai, "request_json", combined_completion)
    combined = owner.post(prefix+"/ai", json={**payload, "section":"season_budget", "budget_categories":["food"],
                                              "preserve_days":True, "days":7})
    assert combined.status_code == 200
    combined = combined.json()
    assert combined["season_plan"]["sources"] == [source]
    assert set(combined["draft"]) == {"links"}
    assert [(row["category"], row["minimum"]) for row in combined["budget_estimates"]] == [("food", "840")]
    assert len(requests) == 1
    monkeypatch.setattr(ai, "request_json", completion)
    plan["sources"] = ["https://example.org/unknown"]
    result = owner.post(prefix+"/ai", json=payload).json()
    assert result["draft"] == {} and result["skipped"] == ["season_plan"]
    assert "season_plan" not in result
    plan["sources"] = [source]
    plan["high"].append(5)
    result = owner.post(prefix+"/ai", json=payload).json()
    assert result["draft"] == {} and result["skipped"] == ["season_plan"]


def test_climate_aggregates_monthly_weather():
    samples = [f"2024-06-{day:02d}" for day in range(1, 31)]
    payload = {"daily": {"time": samples, "temperature_2m_max": [22] * 30, "precipitation_sum": [2] * 30}}
    result = places.monthly_seasons(payload)
    assert len(result) == 12
    assert result[5].model_dump() == {"quality": "unknown", "temp": 22, "rain": "60 мм/мес."}
    assert result[0].quality == "unknown"
