"""SQLite database initialization and session dependency."""

from __future__ import annotations

import os
from collections.abc import Generator
from pathlib import Path

from sqlmodel import Session, SQLModel, create_engine

DEFAULT_DB_PATH = Path(__file__).resolve().parents[1] / "data" / "capacity_modeling.db"


def get_db_url() -> str:
    custom = os.environ.get("CAPMODEL_DB_PATH")
    if custom == ":memory:":
        return "sqlite:///:memory:"
    if custom:
        path = Path(custom)
    else:
        railway_vol = os.environ.get("RAILWAY_VOLUME_MOUNT_PATH")
        if railway_vol:
            path = Path(railway_vol) / "capacity_modeling.db"
        else:
            path = DEFAULT_DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    return f"sqlite:///{path}"


engine = create_engine(
    get_db_url(),
    connect_args={"check_same_thread": False},
)


def init_db(custom_engine=None) -> None:
    target = custom_engine or engine
    SQLModel.metadata.create_all(target)


def get_session() -> Generator[Session]:
    with Session(engine) as session:
        yield session
