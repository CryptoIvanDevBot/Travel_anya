from datetime import date
from decimal import Decimal
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

def web_url(value: str) -> str:
    if not value:
        return value
    url = urlsplit(value)
    if url.scheme not in {"https", "http"} or not url.hostname or url.username or url.password or any(ord(char) <= 32 or char == "\\" for char in value):
        raise ValueError("Укажите ссылку HTTP или HTTPS")
    return value

def cover_url(value: str) -> str:
    approved = {"japan", "madeira", "iceland", "norway", "philip"}
    if value in {f"/images/{name}.jpg" for name in approved}:
        return value
    return web_url(value)

CoverUrl = Annotated[str, StringConstraints(max_length=2048), AfterValidator(cover_url)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, max_length=150)]
Required = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
Long = Annotated[str, StringConstraints(max_length=12000)]
Url = Annotated[str, StringConstraints(max_length=2048), AfterValidator(web_url)]
Currency = Annotated[str, StringConstraints(to_upper=True, pattern=r"^[A-Z]{3}$")]
Money = Annotated[Decimal, Field(ge=0, max_digits=16, decimal_places=2)]
Lat = Annotated[float, Field(ge=-90, le=90)]
Lon = Annotated[float, Field(ge=-180, le=180)]
Status = Literal["idea", "visited"]
Score = Annotated[int, Field(ge=1, le=10)]

class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

class Login(Input):
    login: Annotated[str, StringConstraints(min_length=1, max_length=254)]
    password: Annotated[str, StringConstraints(min_length=1, max_length=128)]

class Register(Login):
    login: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_.-]{3,64}$")]
    password: Annotated[str, StringConstraints(min_length=12, max_length=128)]
    name: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    email: Annotated[str, StringConstraints(max_length=254, pattern=r"^([^\s@]+@[^\s@]+\.[^\s@]+)?$")] = ""
    invite: Annotated[str, StringConstraints(max_length=128)] = ""
    setup: Annotated[str, StringConstraints(max_length=128)] = ""

class Profile(Input):
    name: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    avatar: Url = ""

class PasswordChange(Input):
    current: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    password: Annotated[str, StringConstraints(min_length=12, max_length=128)]

class Season(Input):
    quality: Literal["good", "okay", "bad", "unknown"] = "unknown"
    temp: Annotated[int, Field(ge=-90, le=70)] | None = None
    rain: Short = ""

class Place(Input):
    name: Required
    code: Annotated[str, StringConstraints(pattern=r"^(?:[A-Z]{2})?$")] = ""
    country: Short = ""
    admin_areas: list[Short] = Field(default_factory=list, max_length=3)
    lat: Lat | None = None
    lon: Lon | None = None
    id: Short = ""

    @model_validator(mode="after")
    def check_coordinates(self):
        if (self.lat is None) != (self.lon is None):
            raise ValueError("Укажите обе координаты места")
        return self

class Credit(Input):
    author: Annotated[str, StringConstraints(max_length=500)] = ""
    license: Short = ""
    license_url: Url = ""
    source: Url = ""

class Spot(Input):
    name: Required
    description: Long = ""
    photo: Url = ""
    photo_credit: Credit | None = None
    lat: Lat | None = None
    lon: Lon | None = None
    price: Money | None = None
    website: Url = ""
    map: Url = ""
    priority: Literal["low", "normal", "high"] = "normal"
    visited: bool = False
    notes: Long = ""
    source: Url = ""

class Link(Input):
    name: Required
    url: Annotated[Url, StringConstraints(min_length=1)]
    category: Literal["hotel","flight","restaurant","article","youtube","social","tour","map","other"] = "other"
    notes: Long = ""

class Transport(Input):
    route: Long = ""
    airports: Short = ""
    local: Long = ""
    car: bool = False
    travel_time: Short = ""
    visa: Long = ""
    documents: Long = ""
    sources: list[Url] = Field(default_factory=list, max_length=20)
    checked: date | None = None
    verify_visa: bool = False

class Journal(Input):
    start: date | None = None
    end: date | None = None
    impressions: Long = ""
    places: Long = ""
    notes: Long = ""
    score: Score | None = None
    return_again: bool = False
    photos: list[Url] = Field(default_factory=list, max_length=60)
    actual_rub: Money | None = None

    @model_validator(mode="after")
    def check_dates(self):
        if self.start and self.end and self.end < self.start:
            raise ValueError("Дата окончания должна быть позже начала")
        return self

Category = Literal["flights","stay","food","transport","car","tours","fun","insurance","visa","shopping","other","reserve","trip_total"]
Unit = Literal["person","group","day_person","day_group","night","trip"]

class BudgetInput(Input):
    category: Category
    minimum: Money
    maximum: Money
    currency: Currency = "RUB"
    unit: Unit = "trip"
    notes: Long = ""
    source: Url = ""
    checked: date | None = None
    actual: bool = False
    daily_minimum: Money | None = None
    daily_maximum: Money | None = None
    estimate_period: Literal["day", "night"] = "day"
    estimate_source_days: int | None = Field(None, ge=1, le=365)

    @model_validator(mode="after")
    def check_range(self):
        if self.maximum < self.minimum:
            raise ValueError("Максимум должен быть не меньше минимума")
        if (self.daily_minimum is None) != (self.daily_maximum is None):
            raise ValueError("Укажите обе дневные оценки")
        if self.daily_minimum is not None and (self.daily_maximum < self.daily_minimum or self.category == "flights" or self.actual):
            raise ValueError("Недопустимая дневная оценка")
        if self.estimate_source_days is not None and (self.daily_minimum is None or self.estimate_period != "day"):
            raise ValueError("Укажите бюджет и длительность поездки из источника")
        return self

class Card(Input):
    name: Short = ""
    country: Short = ""
    region: Short = ""
    city: Short = ""
    lat: Lat | None = None
    lon: Lon | None = None
    summary: Annotated[str, StringConstraints(max_length=500)] = ""
    description: Long = ""
    why: Long = ""
    features: Long = ""
    tags: list[Short] = Field(default_factory=list, max_length=24)
    types: list[Short] = Field(default_factory=list, max_length=12)
    days: int | None = Field(None, ge=1, le=365)
    people: int = Field(2, ge=1, le=100)
    departure: Short = "Москва"
    status: Status = "idea"
    priority: int = Field(0, ge=0, le=3)
    cover: CoverUrl = ""
    cover_credit: Credit | None = None
    cover_override: bool = False
    countries: list[Place] | None = Field(None, max_length=20)
    cities: list[Place] | None = Field(None, max_length=30)
    seasons: list[Season] = Field(default_factory=lambda: [Season() for _ in range(12)], min_length=12, max_length=12)
    climate_place: Place | None = None
    season_sources: list[Url] = Field(default_factory=list, max_length=8)
    weather: Long = ""
    season_notes: Long = ""
    high_season: Short = ""
    low_season: Short = ""
    attractions: list[Spot] = Field(default_factory=list, max_length=100)
    links: list[Link] = Field(default_factory=list, max_length=100)
    transport: Transport = Field(default_factory=Transport)
    journal: Journal = Field(default_factory=Journal)
    budget: list[BudgetInput] = Field(default_factory=list, max_length=100)

    @field_validator("status", mode="before")
    @classmethod
    def old_status(cls, status):
        return "idea" if status in ("wanted", "priority", "planning", "booked", "later") else status

    @model_validator(mode="after")
    def check_coordinates(self):
        for point in (self, *self.attractions):
            if (point.lat is None) != (point.lon is None):
                raise ValueError("Укажите обе координаты")
        return self

class EditedCard(Card):
    version: int = Field(ge=1)

class Vote(Input):
    desire: Score
    appeal: Score
    affordability: Score
    logistics: Score

class CommentInput(Input):
    text: Annotated[str, StringConstraints(min_length=1, max_length=4000)]

class Flag(Input):
    value: bool

class Version(Input):
    version: int = Field(ge=1)

class Rate(Input):
    value: Decimal = Field(gt=0, max_digits=18, decimal_places=8)
    date: date

class Settings(Input):
    name: Annotated[str, StringConstraints(min_length=1, max_length=100)] = "Наши путешествия"
    departure: Required = "Москва"
    people: int = Field(2, ge=1, le=100)
    ai: bool = True
    rates: dict[Currency, Rate] = Field(default_factory=dict, max_length=60)

class ExternalPhoto(Input):
    url: Annotated[Url, StringConstraints(min_length=1)]
    caption: Annotated[str, StringConstraints(max_length=200)] = ""

class PhotoOrder(Input):
    ids: list[str] = Field(max_length=60)
    use_as_cover: bool = False

class ImportedPhoto(Input):
    id: Annotated[str, StringConstraints(pattern=r"^[a-f0-9-]{36}$")] | None = None
    url: Url | None = None
    caption: Annotated[str, StringConstraints(max_length=200)] = ""

    @model_validator(mode="after")
    def check_reference(self):
        if bool(self.id) == bool(self.url):
            raise ValueError("Укажите один источник фотографии")
        return self

class ImportedCard(Input):
    card: Card
    photos: list[ImportedPhoto] = Field(default_factory=list, max_length=60)

class ImportBundle(Input):
    version: Literal[1]
    destinations: list[ImportedCard] = Field(max_length=500)
