import io
import json
import os
import secrets
from zipfile import ZipFile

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

from app import ai, media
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
    assert partner.get(prefix+"/destinations",params={"q":"храмы","maximum":500,"minimum":400}).json()["total"]==1
    assert partner.get(prefix+"/destinations",params={"maximum":300}).json()["total"]==0
    assert owner.put(path,json={**card,"version":1,"name":"Киото"}).status_code==200
    assert partner.put(path,json={**card,"version":1}).status_code==409
    vote={"desire":9,"appeal":8,"affordability":6,"logistics":7}
    assert partner.put(path+"/rating",json=vote).json()["score"]==9
    assert owner.put(path+"/rating",json={**vote,"desire":3}).json()["difference"]==6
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
            assert "Мадейра" in prompt
            return json.dumps({"summary":"Справочный черновик","transport":{"visa":"Проверить","sources":["https://source.example"]}})
    monkeypatch.setattr(ai,"provider",Mock)
    result=owner.post(prefix+"/ai",json={"name":"Мадейра"}).json()["draft"]
    assert result["transport"]["verify_visa"]
    assert result["transport"]["sources"]==[]
    assert owner.get(prefix+"/destinations").json()["total"]==0
    monkeypatch.setattr(Mock,"generate",lambda *_:"invalid JSON")
    assert owner.post(prefix+"/ai",json={"name":"Мадейра"}).status_code==502
    monkeypatch.setenv("AI_DAILY_REQUEST_LIMIT","2")
    assert owner.post(prefix+"/ai",json={"name":"Мадейра"}).status_code==429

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
    draft = {
        "summary": "Остров с маршрутами по левадам.",
        "seasons": [{"quality": "good"}],
        "transport": {"visa": "Проверьте правила въезда", "sources": ["непроверенный источник"]},
        "attractions": [{"name": "Пику-ду-Ариейру", "lat": 32.7, "website": "placeholder"}],
        "extra": "Дополнительное поле модели",
    }

    def completion(url, payload, headers):
        assert url == "https://openrouter.ai/api/v1/chat/completions"
        assert payload["stream"] is False
        assert payload["response_format"] == {"type": "json_object"}
        assert headers["Authorization"] == "Bearer fixture-key"
        content = "```json\n" + json.dumps({"draft": draft}, ensure_ascii=False) + "\n```"
        return {"choices": [{"finish_reason": "stop", "message": {"content": [{"type": "text", "text": content}]}}]}

    monkeypatch.setattr(ai, "request_json", completion)
    result = owner.post(prefix+"/ai", json={"name": "Мадейра"})
    assert result.status_code == 200
    output = result.json()
    assert output["skipped"] == ["seasons"]
    assert set(output["draft"]) == {"summary", "attractions", "transport"}
    assert output["draft"]["transport"]["verify_visa"]
    assert output["draft"]["transport"]["sources"] == []
    assert output["draft"]["attractions"][0]["website"] == ""
    assert "lat" not in output["draft"]["attractions"][0]

    result = owner.post(prefix+"/ai", json={"name": "Мадейра", "section": "seasons"})
    assert result.status_code == 502
    assert "не вернул подходящих полей" in result.json()["error"]
