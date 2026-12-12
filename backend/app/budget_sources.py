import re
from calendar import monthrange
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from html import unescape
from typing import Annotated, Literal
from urllib.parse import parse_qsl, urlsplit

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
    maximum: Money | None = None
    currency: Currency
    basis: Literal["day_person", "night_person", "night_room", "trip_person", "multi_day_person", "round_trip_person"]
    room_travelers: Annotated[int, Field(ge=1, le=12)] | None = None
    source_days: Annotated[int, Field(ge=1, le=365)] | None = None
    source: Url
    source_date: Annotated[str, StringConstraints(pattern=r"^\d{4}(?:-\d{2}(?:-\d{2})?)?$")] | None = None
    quote: Annotated[str, StringConstraints(min_length=8, max_length=500)]
    notes: Short = ""

class PlanningEstimate(Input):
    category: Literal["stay", "food", "transport", "flights"]
    minimum: Money
    maximum: Money
    currency: Currency
    basis: Literal["night_person", "day_person", "round_trip_person"]
    notes: Short = ""

estimate_bases = {"stay": "night_person", "food": "day_person", "transport": "day_person", "flights": "round_trip_person"}


def planning_budget(values, sourced, days, departure):
    if not isinstance(values, list):
        return []
    seen = {row.category for row in sourced}
    rows = []
    for value in values[:12]:
        try:
            offer = PlanningEstimate.model_validate(value)
            if offer.category in seen or offer.basis != estimate_bases[offer.category]:
                continue
            if not 0 < offer.minimum <= offer.maximum:
                continue
            notes = ["Ориентир ИИ без подтверждённой цены. Проверьте перед поездкой."]
            scaled = {}
            count = 1
            if offer.category == "flights":
                if not departure:
                    continue
                notes.append(f"Перелёт из города «{departure}» туда и обратно.")
            else:
                period = "night" if offer.basis == "night_person" else "day"
                count = max(0, (days or 0) - 1) if period == "night" else (days or 0)
                scaled = {"daily_minimum": offer.minimum, "daily_maximum": offer.maximum, "estimate_period": period}
            if offer.notes:
                notes.append(offer.notes)
            row = BudgetInput(category=offer.category, minimum=offer.minimum * count, maximum=offer.maximum * count,
                              currency=offer.currency, unit="person", notes=" ".join(notes), **scaled)
        except ValidationError:
            continue
        seen.add(row.category)
        rows.append(row)
    return rows


categories = {
    "flights": r"авиабилет|авиаперел|перел[её]т|\bflights?\b|airfare",
    "stay": r"отел|гостиниц|проживан|хостел|апартамент|accommodation|\bhotels?\b|hostel|room",
    "food": r"ед[ауые]\b|питан|обед|ужин|завтрак|кафе|ресторан|\bfood\b|\bmeals?\b|dining|restaurants?",
    "transport": r"транспорт|проезд|такси|метро|автобус|\bпоезд(?:а|е|ом|ы|ов|ам|ах|ами)?\b|трамвай|\btransport\b|\b(?:bus|train|tram|metro|taxi)\b",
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
per_person = re.compile(r"на (?:одного |1 )?(?:человек|взрослого|туриста|путешественника)|с человека|"
                        r"(?:за|на)\s+чел\.|/\s*чел\b|per (?:person|adult|travell?er|guest)|"
                        r"each (?:person|adult)|/\s*(?:person|adult|pax|pp)\b|per pax|\bp\.p\.", re.I)
whole_trip = re.compile(r"за всю поездку|за вс[её] пребывание|entire trip|whole trip|for the (?:whole |entire )stay", re.I)
day_count = re.compile(r"(?<![\d-])(\d{1,3})[ -]*(?:дней\b|дня\b|день\b|дневн\w*|days?\b)", re.I)
day_pass = r"(?:дневн\w+|суточн\w+) проездн|проездн\w+ на (?:день|сутки)|(?:1[ -]day|one[ -]day|daily) pass"
double_room = re.compile(r"двухместн\w* (?:номер|комнат)|\b(?:double|twin) rooms?\b|room for two", re.I)
basis_markers = {
    "day_person": rf"в день|за день|в сутки|per day|daily|/day|\bдень на человека|{day_pass}",
    "night_person": r"за ночь|в ночь|per night|nightly|/night",
    "night_room": r"за ночь|в ночь|per night|nightly|/night",
}
currency_markers = {
    "RUB": r"₽|руб(?:\.|л|\b)|roubles?|rubles?",
    "EUR": r"€|евро|euros?",
    "USD": r"доллар\w* США|\bUS\s*\$|\bUS dollars?\b",
    "GBP": r"£|фунт(?:ов)?",
    "CNY": r"CN\s*¥|юан\w*|元|\bRMB\b|\byuan\b",
    "JPY": r"JP\s*¥|иен\w*|йен\w*|円|\byen\b",
    "THB": r"฿|бат\w*|\bbaht\b",
    "VND": r"₫|донг\w*|\bđồng\b",
    "TRY": r"₺|турецк\w* лир\w*|\bTurkish lira\b",
    "GEL": r"₾|лари|\blari\b",
    "KRW": r"₩|корейск\w* вон\w*|\bwon\b",
}
number = re.compile(r"\d+(?:(?:[ .,'’]\d{3})+)?(?:[.,]\d{1,2})?")
months = (
    ("январ", "january", "jan"), ("феврал", "february", "feb"), ("март", "march", "mar"),
    ("апрел", "april", "apr"), ("мая", "май", "may"), ("июн", "june", "jun"),
    ("июл", "july", "jul"), ("август", "august", "aug"), ("сентябр", "september", "sep"),
    ("октябр", "october", "oct"), ("ноябр", "november", "nov"), ("декабр", "december", "dec"),
)


def normalize(text):
    text = re.sub(r"<[^>]{1,200}>", " ", unescape(text))
    return " ".join(text.casefold().translate(str.maketrans("—–−’", "---'")).split())


def source_key(url):
    parts = urlsplit(url)
    query = sorted((key, value) for key, value in parse_qsl(parts.query)
                   if not key.lower().startswith("utm_") and key.lower() not in {"gclid", "fbclid"})
    return parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), tuple(query)


def quoted_amounts(text, currency):
    unit = rf"(?:\b{currency}\b|{currency_markers.get(currency, r'(?!)')})"
    price = rf"{number.pattern}(?:\s*(?:тыс\b\.?|[kк]\b))?"
    range_sep = r"\s*(?:[–—-]|до\b|to\b)\s*"
    marked = re.compile(rf"{unit}\s*({price})(?:{range_sep}({price}))?|"
                        rf"({price})(?:{range_sep}({price}))?\s*{unit}", re.I)
    for match in marked.finditer(text):
        for token in filter(None, match.groups()):
            suffix = re.search(r"(?:тыс\.?|[kк])$", token, re.I)
            value = re.sub(r"[ '’]", "", token[:suffix.start()] if suffix else token)
            whole, separator, fractional = value.replace(",", ".").rpartition(".")
            if separator and len(fractional) <= 2:
                amount = Decimal(whole.replace(".", "") + "." + fractional)
            else:
                amount = Decimal(value.replace(".", "").replace(",", ""))
            yield amount * (1000 if suffix else 1)


def fresh_date(offer, source, today, earliest):
    # Keep an unknown date distinct from a source known to be old or future-dated.
    heading = normalize(f"{source.title} {offer.source}")
    context = f"{heading} {normalize(source.excerpt)}"
    explicit_dates = set(re.findall(r"(?<!\d)20\d{2}-\d{2}-\d{2}(?!\d)", heading))
    visible = explicit_dates.pop() if len(explicit_dates) == 1 else ""
    published = ""
    for value, metadata in ((source.published[:10] or visible, True), (offer.source_date, False)):
        if not value:
            continue
        try:
            first = date.fromisoformat(value + {4: "-01-01", 7: "-01"}.get(len(value), ""))
            last = ({4: date(first.year, 12, 31),
                     7: date(first.year, first.month, monthrange(first.year, first.month)[1])}).get(len(value), first)
        except ValueError:
            continue
        if last < earliest or first > today:
            return None
        if metadata or re.search(rf"(?<!\d){re.escape(value)}(?!\d)", context):
            published = published or (value if first >= earliest else "")
            continue
        names = "|".join(months[first.month - 1])
        if len(value) == 7:
            marker = rf"\b(?:{names})\w*\b"
        elif len(value) == 10:
            marker = rf"\b0?{first.day}\s+(?:{names})\w*\b|\b(?:{names})\w*\s+0?{first.day}\b"
        else:
            continue
        if first >= earliest and re.search(rf"\b{first.year}\b", context) and re.search(marker, context):
            published = published or value
    return published


def confirmed_line(value, sources, *, days, people, today, earliest):
    try:
        offer = BudgetOffer.model_validate(value)
    except ValidationError:
        return None
    match = sources.get(source_key(offer.source))
    high = offer.minimum if offer.maximum is None else offer.maximum
    if not match or high < offer.minimum or high <= 0:
        return None
    url, source = match
    quote = normalize(offer.quote)
    excerpt = normalize(source.excerpt)
    if not quote or (excerpt and quote not in excerpt):
        return None
    published = fresh_date(offer, source, today, earliest)
    if published is None:
        return None
    # A quote containing several priced services is ambiguous. Ask the model for just the price and its service.
    matched = {category for category, pattern in categories.items() if re.search(pattern, quote, re.I)}
    if offer.category == "trip_total":
        if not excerpt or matched != {"trip_total"} or offer.basis not in ("day_person", "multi_day_person"):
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
    if offer.minimum not in amounts or high not in amounts:
        return None

    low = offer.minimum
    period = "night" if offer.basis.startswith("night_") else "day"
    date_note = f"Дата источника: {published}." if published else "Дата источника не подтверждена."
    evidence = f"Цена из фрагмента: «{offer.quote}»." if excerpt else (
        f"Предварительная оценка ИИ: «{offer.quote}». Поиск вернул только ссылку. Проверьте цену в источнике."
    )
    notes = [offer.notes, evidence, date_note]
    if offer.basis == "night_room":
        capacity = offer.room_travelers or (2 if double_room.search(quote) else None)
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
        line = BudgetInput(category=offer.category, minimum=low, maximum=high, currency=offer.currency,
                           unit="person", source=url, checked=published if excerpt and len(published) == 10 else None,
                           notes=" ".join(part for part in notes if part), **computed)
    except ValidationError:
        return None
    return line, (bool(excerpt), bool(published))


def confirmed_budget(values, sources, days, people, today, earliest):
    references = {}
    for url, source in sources.items():
        key = source_key(url)
        previous = references.get(key)
        if previous is None or (bool(source.excerpt), bool(source.published)) > (bool(previous[1].excerpt), bool(previous[1].published)):
            references[key] = (url, source)
    lines = {}
    if isinstance(values, list):
        for value in values[:36]:
            candidate = confirmed_line(value, references, days=days, people=people, today=today, earliest=earliest)
            if candidate is not None:
                line, rank = candidate
                if line.category not in lines or rank > lines[line.category][1]:
                    lines[line.category] = candidate
    return [line for line, _ in lines.values()]
