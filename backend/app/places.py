import json
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from html import unescape
from pathlib import Path
from typing import Annotated

import httpx
from fastapi import APIRouter, HTTPException, Query
from pydantic import Field

from .auth import Current
from .db import now
from .schemas import Credit, Input, Place, Required, Season, Short, Url

router = APIRouter(prefix="/places")
country_rows = json.loads(Path(__file__).with_name("countries.json").read_text())
countries = {item["code"]: Place(name=item["name"], code=item["code"], lat=item["lat"], lon=item["lon"]) for item in country_rows}
country_names = {item[key].casefold(): countries[item["code"]] for item in country_rows for key in ("name", "english", "code")}
HEADERS = {"User-Agent": "Our Next Adventure (https://github.com/CryptoIvanDevBot/Travel_anya)"}

# Open-Meteo's settlement search returns several homonyms but omits this peninsula.
# https://ru.wikipedia.org/wiki/Камчатка
supplementary_places = (
    (Place(id="kamchatka-peninsula", name="Камчатка (полуостров)", code="RU", country=countries["RU"].name,
           admin_areas=["Камчатский край"], lat=57, lon=160),
     ("камчатка", "камчатка (полуостров)", "полуостров камчатка", "kamchatka peninsula")),
)

def find_country(name):
    return country_names.get(name.strip().casefold())

def public_json(url, params):
    with httpx.stream("GET", url, params=params, headers=HEADERS, timeout=9, follow_redirects=False) as response:
        response.raise_for_status()
        body = bytearray()
        for block in response.iter_bytes():
            body.extend(block)
            if len(body) > 1_500_000:
                raise ValueError("Response exceeds the size limit")
    return json.loads(body)

@router.get("/countries")
def country_options(member: Current):
    return sorted(countries.values(), key=lambda place: place.name)

@lru_cache(maxsize=256)
def search_cities(query, code):
    payload = public_json("https://geocoding-api.open-meteo.com/v1/search", {
        "name": query, "language": "ru", "count": 35, **({"countryCode": code} if code else {}),
    })
    return [
        Place(name=item["name"], id=str(item["id"]), code=item.get("country_code", ""),
              country=countries[item["country_code"]].name if item.get("country_code") in countries else item.get("country", ""),
              admin_areas=list(dict.fromkeys(item[key] for key in ("admin1", "admin2", "admin3")
                                             if item.get(key) and item[key] != item["name"])),
              lat=item["latitude"], lon=item["longitude"])
        for item in payload.get("results", [])
        if item.get("feature_code", "").startswith("PPL") and (not code or item.get("country_code") == code)
    ]

@router.get("/cities")
def city_options(member: Current, q: Annotated[str, Query(min_length=2, max_length=150)],
                 country: Annotated[list[str] | None, Query(max_length=20)] = None):
    codes = tuple(dict.fromkeys(code for code in country or () if code in countries))
    query = q.strip()
    prefix = " ".join(query.casefold().split())
    local = [place for place, names in supplementary_places
             if len(prefix) >= 4 and (not codes or place.code in codes) and any(name.startswith(prefix) for name in names)]
    try:
        # Country-specific queries preserve matches that would otherwise fall outside the global result limit.
        global_results = search_cities(query, "")
        found = [place for place in global_results if not codes or place.code in codes]
        if codes and not found:
            for code in codes:
                found.extend(search_cities(query, code))
        return list({place.id: place for place in [*local, *found]}.values())[:80]
    except (httpx.HTTPError, ValueError, KeyError) as error:
        if local:
            return local
        raise HTTPException(503, "Справочник городов временно недоступен. Название можно ввести вручную.") from error

def legacy_places(details, country):
    old_city = details.get("city") or ""
    lat, lon = details.get("lat"), details.get("lon")
    country_place = find_country(country) if country else None
    original = {"lat": lat, "lon": lon} if lat is not None and lon is not None else {}
    selected_countries = details.get("countries")
    selected_cities = details.get("cities")
    if selected_countries is None:
        selected_countries = ([country_place.model_dump() if country_place else Place(
            name=country, **({} if old_city else original)).model_dump()] if country else [])
    if selected_cities is None:
        selected_cities = [Place(name=old_city, country=country, code=country_place.code if country_place else "",
                                **original).model_dump()] if old_city else []
    return selected_countries, selected_cities

def monthly_seasons(payload):
    monthly = defaultdict(lambda: defaultdict(list))
    daily = payload["daily"]
    for date, temp, rain in zip(daily["time"], daily["temperature_2m_max"], daily["precipitation_sum"], strict=True):
        if temp is not None and rain is not None:
            monthly[int(date[5:7])][date[:4]].append((temp, rain))
    result = []
    for month in range(1, 13):
        years = [readings for readings in monthly[month].values() if len(readings) >= 26]
        if not years:
            result.append(Season())
            continue
        temperatures = [temp for readings in years for temp, _ in readings]
        temperature = round(sum(temperatures) / len(temperatures))
        precipitation = round(sum(rain for readings in years for _, rain in readings) / len(years))
        quality = "bad" if temperature < 0 or temperature > 35 or precipitation >= 220 else "okay"
        if 16 <= temperature <= 28 and precipitation <= 100:
            quality = "good"
        result.append(Season(quality=quality, temp=temperature, rain=f"{precipitation} мм/мес."))
    return result

@lru_cache(maxsize=128)
def historic_climate(lat, lon, end_year):
    start_year = end_year - 9
    payload = public_json("https://archive-api.open-meteo.com/v1/archive", {
        "latitude": lat, "longitude": lon, "start_date": f"{start_year}-01-01",
        "end_date": f"{end_year}-12-31", "daily": "temperature_2m_max,precipitation_sum",
        "timezone": "auto",
    })
    return monthly_seasons(payload)

@router.post("/climate")
def climate(place: Place, member: Current):
    if place.lat is None or place.lon is None:
        raise HTTPException(422, "Выберите место с координатами")
    end = now().year - 1
    try:
        return {"seasons": historic_climate(round(place.lat, 3), round(place.lon, 3), end),
                "period": f"{end - 9}–{end}"}
    except (httpx.HTTPError, ValueError, KeyError) as error:
        raise HTTPException(503, "Не удалось получить климатические данные Open-Meteo") from error

def cleaned(value):
    return unescape(re.sub(r"<[^>]*>", "", value)).strip()

commons_api = "https://commons.wikimedia.org/w/api.php"
image_query = {"action": "query", "format": "json", "formatversion": 2, "prop": "imageinfo",
               "iiprop": "url|extmetadata|mime|size", "iiurlwidth": 900,
               "iiextmetadatafilter": "Artist|LicenseShortName|LicenseUrl"}
non_photo = re.compile(
    r"\b(?:flag|flags|vlag|drapeau|bandera|bandiera|wappen|fahne|coat of arms|emblem|symbol|logo|"
    r"map|location|locator|diagram|blank|icon|collage|montage|painting|engraving|illustration|portrait)\b|"
    r"флаг|герб|карта|логотип|国旗|國旗",
    re.I,
)

def first_photo(response, excluded=()):
    pages = response.get("query", {}).get("pages", [])
    for file in sorted(pages, key=lambda page: page.get("index", 0)):
        if non_photo.search(file.get("title", "").replace("_", " ")):
            continue
        info = (file.get("imageinfo") or [{}])[0]
        if info.get("mime") != "image/jpeg" or info.get("width", 0) < 700 or info.get("height", 0) < 350:
            continue
        meta = info.get("extmetadata", {})

        def attr(key):
            return meta.get(key, {}).get("value", "")

        image = info.get("thumburl") or info.get("url")
        if image and image not in excluded and attr("LicenseShortName") and info.get("descriptionurl"):
            credit = Credit(author=cleaned(attr("Artist"))[:500], license=cleaned(attr("LicenseShortName"))[:150],
                            license_url=attr("LicenseUrl"), source=info["descriptionurl"])
            return {"cover": image, "cover_credit": credit}
    return None

def commons_search(query, excluded=()):
    response = public_json(commons_api, {**image_query, "generator": "search", "gsrnamespace": 6,
                                        "gsrlimit": 12, "gsrsearch": query})
    if response.get("error"):
        raise ValueError("Commons search failed")
    return first_photo(response, excluded)

@lru_cache(maxsize=128)
def wikimedia_cover(name, country, country_only=False, excluded=()):
    if country_only:
        official = find_country(name)
        english = next((row["english"] for row in country_rows if official and row["code"] == official.code), name)
        search_name = re.sub(r'["\\]', "", english)
        for query in (f'deepcat:"Featured pictures of {search_name}" filetype:bitmap',
                      f'"{search_name}" (landscape OR panorama OR landmark) filetype:bitmap'):
            photo = commons_search(query, excluded)
            if photo:
                return photo
        return None
    for language in ("ru", "en"):
        titles = [name, f"{name}, {country}"] if country and country != name else [name]
        response = public_json(f"https://{language}.wikipedia.org/w/api.php", {
            "action": "query", "format": "json", "formatversion": 2, "titles": "|".join(titles),
            "redirects": 1, "prop": "pageimages|pageprops", "piprop": "name|thumbnail",
            "pithumbsize": 900, "pilicense": "free",
        })
        for page in response.get("query", {}).get("pages", []):
            if "disambiguation" in page.get("pageprops", {}) or not page.get("pageimage"):
                continue
            photo = first_photo(public_json(commons_api, {**image_query, "titles": f"File:{page['pageimage']}"}), excluded)
            if photo:
                return photo
    name = re.sub(r'["\\]', "", name)
    country = re.sub(r'["\\]', "", country)
    location = f' "{country}"' if country and country != name else ""
    return commons_search(f'"{name}"{location} filetype:bitmap', excluded)

@router.post("/cover")
def cover(place: Place, member: Current, country_only: bool = False,
          exclude: Annotated[list[Url] | None, Query(max_length=12)] = None):
    try:
        is_country = country_only or (not place.country and not place.id and find_country(place.name) is not None)
        result = wikimedia_cover(place.name, place.country, is_country, tuple(exclude or ()))
    except (httpx.HTTPError, ValueError, KeyError) as error:
        raise HTTPException(503, "Wikimedia Commons временно недоступен") from error
    if not result:
        raise HTTPException(404, "Подходящее фото не найдено. Можно указать ссылку вручную.")
    return result

class SpotPhotoRequest(Input):
    names: list[Required] = Field(min_length=1, max_length=12)
    country: Short = ""

@lru_cache(maxsize=256)
def spot_photo(name, country):
    try:
        cover = wikimedia_cover(name, country)
    except (httpx.HTTPError, ValueError, KeyError):
        return None
    return {"photo": cover["cover"], "photo_credit": cover["cover_credit"]} if cover else None

@router.post("/spot-photos")
def spot_photos(data: SpotPhotoRequest, member: Current):
    names = list(dict.fromkeys(data.names))
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = pool.map(lambda name: spot_photo(name, data.country), names)
        return {name: photo for name, photo in zip(names, results) if photo}
