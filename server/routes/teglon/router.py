"""Fetch suggested pointings and coverage-adjusted contours from the Teglon API for the browser.

The browser calls these routes rather than Teglon itself, so Teglon's bearer token stays on the
server and gwtm can check login and resolve event names before asking Teglon.

The whole feature is switched by TEGLON_API_URL. When it is empty only `status_router` is
registered, which tells the frontend to hide every Teglon control; the proxy routes do not exist.
Teglon's status codes and JSON bodies are passed through unchanged, since the frontend acts on
Teglon's own messages and run fields (for example a 404 carrying a setup run's task_id).
"""

import logging
import re

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from server.auth.auth import get_current_user
from server.config import settings
from server.core.enums.instrumenttype import InstrumentType
from server.core.enums.pointingstatus import PointingStatus
from server.db.database import get_db
from server.db.models.gw_alert import GWAlert
from server.db.models.instrument import Instrument
from server.db.models.pointing import Pointing
from server.db.models.pointing_event import PointingEvent

status_router = APIRouter(prefix="/teglon", tags=["teglon"])
router = APIRouter(
    prefix="/teglon", tags=["teglon"], dependencies=[Depends(get_current_user)]
)

logger = logging.getLogger(__name__)

TASK_ID = re.compile(r"^[A-Za-z0-9-]{1,64}$")

# The browser gives up after 30 s, so a slow Teglon must fail before that. Teglon does its
# heavy work in background runs, so its routes normally answer in well under a second.
TIMEOUT = httpx.Timeout(20.0, connect=5.0)


def teglon_enabled() -> bool:
    return bool(settings.TEGLON_API_URL)


@status_router.get("/status")
def status():
    return {"enabled": teglon_enabled()}


def resolve_graceid(db: Session, graceid: str) -> str:
    """The event's graceid, accepting an alternate id (GW190425 -> S190425z)."""
    alert = db.query(GWAlert).filter(GWAlert.graceid == graceid).first()
    if not alert:
        alert = db.query(GWAlert).filter(GWAlert.alternateid == graceid).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    return alert.graceid


def check_instrument(db: Session, instrument_id: int) -> None:
    instrument = db.query(Instrument).filter(Instrument.id == instrument_id).first()
    if not instrument:
        raise HTTPException(status_code=404, detail="Instrument not found")
    if instrument.instrument_type != InstrumentType.photometric:
        raise HTTPException(
            status_code=400,
            detail="Teglon only suggests pointings for photometric instruments",
        )


def forward(method: str, path: str, params: dict) -> JSONResponse:
    try:
        resp = httpx.request(
            method,
            settings.TEGLON_API_URL.rstrip("/") + path,
            params=params,
            headers={"Authorization": "Bearer " + settings.TEGLON_API_TOKEN},
            timeout=TIMEOUT,
        )
    except httpx.TimeoutException:
        return JSONResponse(
            {"message": "Teglon did not respond in time"}, status_code=504
        )
    except httpx.HTTPError:
        return JSONResponse({"message": "Teglon is unavailable"}, status_code=502)
    # Teglon rejecting gwtm's service token is a server misconfiguration, not an expired user
    # session. Passing it on as 401 would make the browser client drop the user's login.
    if resp.status_code in (401, 403):
        logger.error(
            "Teglon rejected gwtm's service token (HTTP %s); check TEGLON_API_TOKEN",
            resp.status_code,
        )
        return JSONResponse(
            {"message": "Teglon rejected gwtm's service token"}, status_code=502
        )
    try:
        body = resp.json()
    except ValueError:
        return JSONResponse(
            {"message": "Teglon returned an unexpected response"}, status_code=502
        )
    return JSONResponse(body, status_code=resp.status_code)


@router.get("/suggested_pointings")
def suggested_pointings(
    graceid: str,
    instrument_id: int,
    exclude_planned: bool = False,
    db: Session = Depends(get_db),
):
    graceid = resolve_graceid(db, graceid)
    check_instrument(db, instrument_id)
    return forward(
        "GET",
        "/suggested_pointings",
        {
            "graceid": graceid,
            "instrument_id": instrument_id,
            "exclude_planned": str(exclude_planned).lower(),
        },
    )


@router.post("/planned_runs")
def start_planned_run(graceid: str, instrument_id: int, db: Session = Depends(get_db)):
    graceid = resolve_graceid(db, graceid)
    check_instrument(db, instrument_id)
    return forward(
        "POST", "/planned_runs", {"graceid": graceid, "instrument_id": instrument_id}
    )


@router.get("/planned_runs/{task_id}")
def planned_run_status(task_id: str):
    if not TASK_ID.match(task_id):
        raise HTTPException(status_code=400, detail="Invalid task id")
    return forward("GET", "/planned_runs/" + task_id, {})


@router.get("/contours")
def contours(
    graceid: str,
    include_planned: bool = Query(False),
    db: Session = Depends(get_db),
):
    graceid = resolve_graceid(db, graceid)
    return forward(
        "GET",
        "/contours",
        {"graceid": graceid, "include_planned": str(include_planned).lower()},
    )


def event_counts(db: Session, graceid: str) -> dict[int, int]:
    rows = (
        db.query(Pointing.instrumentid, func.count(Pointing.id))
        .join(PointingEvent, PointingEvent.pointingid == Pointing.id)
        .filter(
            PointingEvent.graceid == graceid,
            Pointing.status.in_([PointingStatus.planned, PointingStatus.completed]),
        )
        .group_by(Pointing.instrumentid)
        .all()
    )
    return dict(rows)


def completed_counts(db: Session) -> dict[int, int]:
    rows = (
        db.query(Pointing.instrumentid, func.count(Pointing.id))
        .join(PointingEvent, PointingEvent.pointingid == Pointing.id)
        .filter(Pointing.status == PointingStatus.completed)
        .group_by(Pointing.instrumentid)
        .all()
    )
    return dict(rows)


@router.get("/instrument_counts")
def instrument_counts(graceid: str, db: Session = Depends(get_db)):
    """Pointings per instrument id, used to order the instrument dropdown: planned or completed
    for this event, and completed for any event."""
    graceid = resolve_graceid(db, graceid)
    return {"event": event_counts(db, graceid), "reporting": completed_counts(db)}
