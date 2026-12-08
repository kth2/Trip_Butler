"""Hotel dates from the trip's flight.

The same rules run in the app (web/src/lib/stay.ts) so the dates you see are
the dates the collector searches. Times are local: landing time at the
destination, take-off time at the destination for the way home.

* Check-in is the day you land. Landing before `stay_night_before_hour`
  (06:00 by default) also books the night before, so there is a bed waiting.
* Check-out is the day you leave for the airport: take-off minus
  `airport_buffer_minutes`. A 01:30 flight means leaving the evening before,
  so that is the check-out day.
* Notes say how long you wait for check-in or after check-out.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any


@dataclass
class Stay:
    checkin: date
    checkout: date | None
    notes: list[str]

    @property
    def note(self) -> str:
        return " ".join(self.notes)


def _dt(v: Any) -> datetime | None:
    if not v:
        return None
    if isinstance(v, datetime):
        return v.replace(tzinfo=None)
    try:
        return datetime.fromisoformat(str(v).replace("Z", "")).replace(tzinfo=None)
    except ValueError:
        return None


def _d(v: Any) -> date | None:
    if not v:
        return None
    return v if isinstance(v, date) and not isinstance(v, datetime) else date.fromisoformat(str(v)[:10])


def _hm(t: datetime) -> str:
    return t.strftime("%H:%M")


def _day(d: date) -> str:
    return f"{d.strftime('%a')} {d.day} {d.strftime('%b')}"


def _hours(minutes: float) -> str:
    h = round(minutes / 60 * 2) / 2
    return f"{h:g} hour{'s' if h != 1 else ''}"


def stay_from_flight(flight: dict[str, Any], prefs: dict[str, Any]) -> Stay | None:
    """Check-in and check-out for a flight row (trip_flight_times). None if the flight has no dates."""
    checkin_h = int(prefs.get("stay_checkin_hour", 15))
    checkout_h = int(prefs.get("stay_checkout_hour", 12))
    before_h = int(prefs.get("stay_night_before_hour", 6))
    buffer_m = int(prefs.get("airport_buffer_minutes", 180))
    transfer_m = int(prefs.get("arrival_transfer_minutes", 90))
    notes: list[str] = []

    arrive = _dt(flight.get("arrive_time"))
    if arrive is not None:
        checkin = arrive.date()
        if before_h and arrive.hour < before_h:
            checkin -= timedelta(days=1)
            notes.append(f"You land {_day(arrive.date())} at {_hm(arrive)}, so the stay starts the night before and a bed is ready when you arrive.")
        else:
            # Time between reaching the hotel and the usual check-in.
            wait = (arrive.replace(hour=checkin_h, minute=0) - arrive).total_seconds() / 60 - transfer_m
            if wait > 60:
                notes.append(f"You land {_day(arrive.date())} at {_hm(arrive)}, so you reach the hotel about {_hours(wait)} before the usual {checkin_h:02d}:00 check-in: ask for early check-in or leave bags at the hotel.")
            else:
                notes.append(f"You land {_day(arrive.date())} at {_hm(arrive)}.")
    else:
        d = _d(flight.get("depart_date"))
        if d is None:
            return None
        checkin = d
        notes.append("Landing time unknown, so check-in is the departure date. Check the flight lands that day.")

    checkout: date | None = None
    take_off = _dt(flight.get("return_depart_time"))
    if take_off is not None:
        leave = take_off - timedelta(minutes=buffer_m)
        checkout = leave.date()
        gap = (leave - leave.replace(hour=checkout_h, minute=0)).total_seconds() / 60
        if leave.date() < take_off.date():
            notes.append(f"Your flight home leaves {_day(take_off.date())} at {_hm(take_off)}, so you head to the airport the evening before; check-out is that day.")
        elif gap > 120:
            notes.append(f"Your flight home leaves at {_hm(take_off)}: about {_hours(gap)} between the {checkout_h:02d}:00 check-out and leaving for the airport, so ask for a late check-out or leave bags at the hotel.")
        else:
            notes.append(f"Your flight home leaves {_day(take_off.date())} at {_hm(take_off)}.")
    elif flight.get("return_date"):
        checkout = _d(flight["return_date"])
    if checkout is not None and checkout <= checkin:
        checkout = checkin + timedelta(days=1)
    return Stay(checkin, checkout, notes)
