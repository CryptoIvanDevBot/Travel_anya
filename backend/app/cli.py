import argparse
import getpass
import os
import secrets

from sqlalchemy import delete, func, select

from .auth import hasher
from .db import Session
from .destinations import write_card
from .models import Destination, Favorite, Member, Rating, Refresh, User, Workspace
from .schemas import BudgetInput, Card, Season, Settings, Spot

DEMO_LOGIN = "adventure-demo"
examples = [
    ("Норвежские фьорды","Норвегия",68.09,13.23,"Посёлки Лофотенских островов, фьорды и долгие прогулки вдоль воды.","Природа","Рейне",9,[6,7,8],"wanted",185000,"norway"),
    ("Филиппины","Филиппины",11.19,119.39,"Лагуны Палавана, островные прогулки и тихие пляжи.","Пляж","Эль-Нидо",14,[1,2,3,4],"later",285000,"philip"),
    ("Доломиты","Италия",46.48,11.80,"Альпийские тропы, озёра и рассветы среди горных вершин.","Горы","Тре-Чиме-ди-Лаваредо",8,[6,7,8,9],"wanted",210000,""),
    ("Каппадокия","Турция",38.64,34.83,"Долины с необычными скалами и пещерные города в центре Анатолии.","Культура","Музей Гёреме",5,[4,5,9,10],"visited",105000,""),
    ("Шерегеш","Россия",52.92,87.99,"Несколько дней на склонах Горной Шории, снежный лес и прогулки.","Горы","Гора Зелёная",6,[12,1,2,3],"idea",80000,""),
    ("Исландия","Исландия",63.62,-19.99,"Водопады, чёрные пляжи и небольшое роуд-трип путешествие по южному берегу.","Природа","Сельяландсфосс",10,[6,7,8,9],"wanted",320000,"iceland"),
    ("Мадейра","Португалия",32.76,-16.96,"Тропы вдоль левад, зелёные скалы над океаном и закаты в Фуншале.","Природа","Пику-ду-Ариейру",8,[4,5,6,9,10],"planning",185000,"madeira"),
    ("Япония","Япония",35.01,135.77,"Храмы Киото, улочки старого города и неспешные прогулки в сезон сакуры.","Культура","Киёмидзу-дэра",12,[3,4,10,11],"priority",245000,"japan"),
]

def seed(db, member):
    if db.scalar(select(func.count(Destination.id)).where(Destination.workspace_id == member.workspace_id)):
        raise SystemExit("Демо можно добавить только в пустое пространство")
    for name,country,lat,lon,summary,kind,spot,days,good,status,amount,image in examples:
        write_card(db,member,Card(name=name,country=country,lat=lat,lon=lon,summary=summary,description=summary,
            types=[kind],tags=[kind.lower(), "демо"],status=status,days=days,priority=3 if status=="priority" else 0,
            cover=f"/images/{image}.jpg" if image else "",
            seasons=[Season(quality="good" if month in good else "okay" if month % 2 == 0 else "unknown") for month in range(1,13)],
            attractions=[Spot(name=spot,description=f"Одна из остановок в маршруте «{name}».")],
            budget=[BudgetInput(category=category, minimum=round(amount*factor*0.85), maximum=round(amount*factor*1.15),
                                notes="Демонстрационная оценка, не актуальное предложение.")
                    for category,factor in [("flights",0.5),("stay",0.3),("other",0.2)]]))
    db.commit()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command",choices=["reset-password","seed","preview"])
    parser.add_argument("login",nargs="?")
    args = parser.parse_args()
    with Session() as db:
        if args.command=="preview":
            if os.environ.get("PREVIEW_DEMO")!="true":
                parser.error("Нужно явно включить PREVIEW_DEMO в изолированном тестовом проекте")
            if db.scalar(select(func.count(User.id))):
                parser.error("Для предпросмотра нужна пустая база")
            user=User(name="Аня",login=DEMO_LOGIN,password=hasher.hash(secrets.token_urlsafe(48)))
            workspace=Workspace(name="Наши путешествия",settings=Settings().model_dump(mode="json"))
            db.add_all([user,workspace])
            db.flush()
            member=Member(user_id=user.id,workspace_id=workspace.id,role="owner")
            db.add(member)
            seed(db,member)
            partner = User(name="Иван", login="adventure-preview-partner", password=hasher.hash(secrets.token_urlsafe(48)))
            db.add(partner)
            db.flush()
            db.add(Member(user_id=partner.id, workspace_id=workspace.id, role="member"))
            for row in db.scalars(select(Destination).where(Destination.status.in_(["priority","planning","visited"]))):
                desire = 10 if row.status == "priority" else 8
                for person, score in [(user, desire), (partner, desire - 1)]:
                    db.add(Rating(destination_id=row.id,user_id=person.id,desire=score,appeal=9,affordability=7,logistics=8))
                if row.status == "priority":
                    db.add(Favorite(destination_id=row.id, user_id=user.id))
            db.commit()
            return
        if not args.login:
            parser.error("Укажите логин")
        user=db.scalar(select(User).where(User.login==args.login.lower()))
        if not user:
            parser.error("Пользователь не найден")
        member=db.scalar(select(Member).where(Member.user_id==user.id))
        if args.command=="seed":
            if member.role!="owner":
                parser.error("Демо может добавить владелец")
            seed(db,member)
            return
        password=getpass.getpass("Новый пароль: ")
        if not 12<=len(password.strip())<=128 or getpass.getpass("Повторите пароль: ")!=password:
            parser.error("Пароли должны совпадать и содержать 12–128 символов")
        user.password=hasher.hash(password.strip())
        db.execute(delete(Refresh).where(Refresh.user_id==user.id))
        db.commit()
        print("Пароль изменён, прежние сеансы закрыты.")

if __name__=="__main__":
    main()
