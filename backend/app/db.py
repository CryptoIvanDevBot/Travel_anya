import os
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

def now():
    return datetime.now(timezone.utc)

def uid():
    return str(uuid4())

engine = create_engine(
    os.environ["DATABASE_URL"], pool_pre_ping=True, pool_size=5, max_overflow=5,
)
Session = sessionmaker(engine, expire_on_commit=False)

class Base(DeclarativeBase):
    pass

def database():
    with Session() as db:
        yield db
