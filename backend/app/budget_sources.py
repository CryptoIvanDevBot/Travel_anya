import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, ValidationError

from .schemas import BudgetInput, Category, Currency, Input, Money, Short, Url


@dataclass(frozen=True)
class SearchSource:
    title: str
    excerpt: str = ""
    published: str = ""


class BudgetOffer(Input):
    category: Category
    minimum: Money
    maximum: Money
    currency: Currency
    basis: Literal["day_person", "night_person", "night_room", "trip_person", "multi_day_person", "round_trip_person"]
    room_travelers: Annotated[int, Field(ge=1, le=12)] | None = None
    source_days: Annotated[int, Field(ge=1, le=365)] | None = None
    source: Url
    source_date: Annotated[str, StringConstraints(pattern=r"^\d{4}(?:-\d{2}(?:-\d{2})?)?$")] | None = None
    quote: Annotated[str, StringConstraints(min_length=8, max_length=500)]
    notes: Short = ""


categories = {
    "flights": r"авиабилет|авиаперел|перел[её]т|\bflights?\b|airfare",
    "stay": r"отел|гостиниц|проживан|хостел|апартамент|accommodation|\bhotels?\b|hostel|room",
    "food": r"ед[ауые]\b|питан|обед|ужин|завтрак|кафе|ресторан|\bfood\b|\bmeals?\b|dining|restaurants?",
    "transport": r"транспорт|проезд|такси|метро|автобус|\bпоезд(?:а|е|ом|ы|ов|ам|ах|ами)?\b|трамвай|\btransport\b|\b(?:bus|train|tram|metro|taxi|fares?)\b",
    "car": r"аренд[ауы] (?:авто|машин)|car rental|rental car|rent a car",
    "tours": r"экскурс|гид\b|guided tours?|excursions?",
    "fun": r"развлечен|музе[йияе]|аттракцион|зоопарк|\bmuseums?\b|entertainment|attraction|admission",
    "insurance": r"страхов|insurance",
    "visa": r"\bвиз[аыуе]\b|визов|\bvisas?\b",
    "shopping": r"покупк|сувенир|shopping|souvenirs?",
    "other": r"прочие расходы|other expenses|miscellaneous",
    "reserve": r"резерв|непредвиденн|contingency|emergency fund",
    "trip_total": r"(?:общий бюджет|общая стоимость)\b|бюджет\w*\s+(?:на |за |всей )?поездк|всего за поездку|"
                  r"\b(?:total|overall|entire) (?:trip cost|travel budget|trip budget)|\bbudget for (?:the )?(?:whole |entire )?trip|\btrip budget",
}
round_trip = re.compile(r"туда.{0,12}обратно|в обе стороны|round[ -]trip|return (?:flight|ticket|fare)", re.I)
one_way = re.compile(r"в одну сторону|one[ -]way|outbound only", re.I)
per_person = re.compile(r"на (?:одного |1 )?человек|с человека|per (?:person|adult|travell?er)|each (?:person|adult)|/person", re.I)
whole_trip = re.compile(r"за всю поездку|за вс[её] пребывание|entire trip|whole trip|for the (?:whole |entire )stay", re.I)
day_count = re.compile(r"(?<![\d-])(\d{1,3})[ -]*(?:дней\b|дня\b|день\b|дневн\w*|days?\b)", re.I)
day_pass = r"(?:дневн\w+|суточн\w+) проездн|(?:1[ -]day|one[ -]day|daily) pass"
double_room = re.compile(r"двухместн\w* (?:номер|комнат)|\bdouble room\b|room for two", re.I)
basis_markers = {
    "day_person": rf"в день|за день|в сутки|per day|daily|/day|\bдень на человека|{day_pass}",
    "night_person": r"за ночь|в ночь|per night|nightly|/night",
    "night_room": r"за ночь|в ночь|per night|nightly|/night",
}
currency_markers = {
    "RUB": r"₽|руб(?:\.|л|\b)|roubles?|rubles?",
    "EUR": r"€|евро|euros?",
    "USD": r"доллар(?:ов)? США|\bUS\s*\$|\bUS dollars?\b",
    "GBP": r"£|фунт(?:ов)?",
}
number = re.compile(r"\d+(?:(?:[ .,'’]\d{3})+)?(?:[.,]\d{1,2})?")
months = (
    ("январ", "january", "jan"), ("феврал", "february", "feb"), ("март", "march", "mar"),
    ("апрел", "april", "apr"), ("мая", "май", "may"), ("июн", "june", "jun"),
    ("июл", "july", "jul"), ("август", "august", "aug"), ("сентябр", "september", "sep"),
    ("октябр", "october", "oct"), ("ноябр", "november", "nov"), ("декабр", "december", "dec"),
)


def normalize(text):
    return " ".join(text.casefold().split())


def quoted_amounts(text, currency):
    unit = rf"(?:\b{currency}\b|{currency_markers.get(currency, r'(?!)')})"
    price = number.pattern
    range_sep = r"\s*(?:[–—-]|до\b|to\b)\s*"
    marked = re.compile(rf"{unit}\s*({price})(?:{range_sep}({price}))?|"
                        rf"({price})(?:{range_sep}({price}))?\s*{unit}", re.I)
    for match in marked.finditer(text):
        for token in filter(None, match.groups()):
            value = re.sub(r"[ '’]", "", token)
            whole, separator, fractional = value.replace(",", ".").rpartition(".")
            if separator and len(fractional) <= 2:
                yield Decimal(whole.replace(".", "") + "." + fractional)
            else:
                yield Decimal(value.replace(".", "").replace(",", ""))


def fresh_date(offer, source, today, earliest):
    def first_day(value):
        return date.fromisoformat(value + {4: "-01-01", 7: "-01"}.get(len(value), ""))

    published = source.published[:10] or offer.source_date
    if not published:
        return None
    try:
        first = first_day(published)
        price_date = first_day(offer.source_date) if offer.source_date else first
    except ValueError:
        return None
    if not (earliest <= first <= today and earliest <= price_date <= today):
        return None
    if source.published:
        return published
    context = normalize(f"{source.title} {source.excerpt} {offer.source}")
    if published in context:
        return published
    if len(published) == 4 or not re.search(rf"\b{first.year}\b", context):
        return None
    names = "|".join(months[first.month - 1])
    if len(published) == 7 and re.search(rf"\b(?:{names})\w*\b", context):
        return published
    if re.search(rf"\b0?{first.day}\s+(?:{names})\w*\b|\b(?:{names})\w*\s+0?{first.day}\b", context):
        return published
    return None


def confirmed_line(value, sources, *, days, people, today, earliest):
    try:
        offer = BudgetOffer.model_validate(value)
    except ValidationError:
        return None
    source = sources.get(offer.source)
    if not source or offer.maximum < offer.minimum:
        return None
    quote = normalize(offer.quote)
    if quote not in normalize(source.excerpt):
        return None
    published = fresh_date(offer, source, today, earliest)
    if not published:
        return None
    # A quote containing several priced services is ambiguous. Ask the model for just the price and its service.
    matched = {category for category, pattern in categories.items() if re.search(pattern, quote, re.I)}
    if offer.category == "trip_total":
        if matched != {"trip_total"} or offer.basis not in ("day_person", "multi_day_person"):
            return None
    elif matched - {"trip_total"} != {offer.category}:
        return None
    if offer.category == "flights" and (offer.basis != "round_trip_person" or not round_trip.search(quote) or one_way.search(quote)):
        return None
    if offer.basis == "round_trip_person" and offer.category != "flights":
        return None
    if offer.basis in basis_markers and not re.search(basis_markers[offer.basis], quote, re.I):
        return None
    individual_pass = offer.category == "transport" and offer.basis == "day_person" and re.search(day_pass, quote)
    if offer.basis in ("day_person", "night_person", "multi_day_person", "round_trip_person") and not (per_person.search(quote) or individual_pass):
        return None
    durations = set(day_count.findall(quote))
    if offer.basis == "multi_day_person" and (offer.source_days is None or durations != {str(offer.source_days)}):
        return None
    if offer.basis == "trip_person" and durations:
        return None
    if offer.basis == "trip_person" and offer.category in {"stay", "food", "transport", "car"}:
        if not (whole_trip.search(quote) and per_person.search(quote)):
            return None
    amounts = set(quoted_amounts(quote, offer.currency))
    if offer.minimum not in amounts or offer.maximum not in amounts:
        return None

    low, high = offer.minimum, offer.maximum
    period = "night" if offer.basis.startswith("night_") else "day"
    notes = ["Оценка по источнику.", offer.notes, f"Цена в статье ({published}): «{offer.quote}»."]
    if offer.basis == "night_room":
        capacity = offer.room_travelers
        if capacity is None:
            return None
        mentioned = re.search(rf"\b{capacity}\s*(?:гост(?:ей|я|ь)|чел(?:овек)?|взрослых|guests?|persons?|adults?|people)\b", quote)
        if not (mentioned or capacity == 2 and double_room.search(quote)):
            return None
        rooms = (people + capacity - 1) // capacity
        low, high = ((amount * rooms / people).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                     for amount in (low, high))
        notes.append(f"Расчёт на человека: {rooms} номер(а) на {people} чел.")
    computed = {}
    if offer.basis in basis_markers or offer.basis == "multi_day_person":
        count = max(0, (days or 0) - 1) if period == "night" else (days or 0)
        computed = {"daily_minimum": low, "daily_maximum": high, "estimate_period": period}
        if offer.basis == "multi_day_person":
            computed["estimate_source_days"] = offer.source_days
            notes.append(f"Сумма в источнике за {offer.source_days} дн. Пересчитывается пропорционально длительности поездки.")
        divisor = offer.source_days if offer.basis == "multi_day_person" else 1
        low, high = (amount * count for amount in (low, high))
        if divisor != 1:
            low, high = ((amount / divisor).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) for amount in (low, high))
    try:
        return BudgetInput(category=offer.category, minimum=low, maximum=high, currency=offer.currency,
                           unit="person", source=offer.source, checked=published if len(published) == 10 else None,
                           notes=" ".join(part for part in notes if part), **computed)
    except ValidationError:
        return None


def confirmed_budget(values, sources, days, people, today, earliest):
    lines = {}
    if isinstance(values, list):
        for value in values[:36]:
            line = confirmed_line(value, sources, days=days, people=people, today=today, earliest=earliest)
            if line is not None:
                lines.setdefault(line.category, line)
    return list(lines.values())
