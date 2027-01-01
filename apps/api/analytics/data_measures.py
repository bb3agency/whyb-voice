"""What each measure of a `DataQuery` is called, how it is counted and who may see it (D-1317)."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Final, Literal

from apps.api.analytics.data_query import Dimension, Measure
from apps.api.core.rbac import Permission

Source = Literal["calls", "leads", "contacts", "callbacks", "spend"]
Unit = Literal["count", "percent", "minutes", "seconds", "inr"]


@dataclass(frozen=True, slots=True)
class MeasureDef:
    label: str
    unit: Unit
    #: The rows it needs. A rate or a price needs two.
    sources: tuple[Source, ...]
    #: The permission the screen that shows it asks for.
    permission: Permission
    #: How it is counted, in one clause a person understands.
    counted: str


MEASURE_DEFS: Final[Mapping[Measure, MeasureDef]] = {
    "calls": MeasureDef("Calls", "count", ("calls",), "calls:read", "every call that started"),
    "answered": MeasureDef(
        "Answered calls", "count", ("calls",), "calls:read", "calls where somebody spoke"
    ),
    "answer_rate": MeasureDef(
        "Answer rate", "percent", ("calls",), "calls:read", "answered calls out of all calls"
    ),
    "missed": MeasureDef(
        "Missed calls", "count", ("calls",), "calls:read", "calls that ended with nobody speaking"
    ),
    "people": MeasureDef(
        "People", "count", ("calls",), "calls:read", "each person once, however many calls"
    ),
    "people_answered": MeasureDef(
        "People who answered",
        "count",
        ("calls",),
        "calls:read",
        "each person once, by their latest answered call; a call we cut short is not one",
    ),
    "talk_minutes": MeasureDef(
        "Talk minutes", "minutes", ("calls",), "calls:read", "minutes on answered calls"
    ),
    "average_seconds": MeasureDef(
        "Average call length",
        "seconds",
        ("calls",),
        "calls:read",
        "seconds, over calls that were completed",
    ),
    "leads": MeasureDef(
        "Interested people",
        "count",
        ("leads",),
        "leads:read",
        "people who first showed interest in these days (interested, goal reached or won), "
        "each once",
    ),
    "reached_goal": MeasureDef(
        "People at the goal stage",
        "count",
        ("leads",),
        "leads:read",
        "of the people who first showed interest in these days, those now at goal reached or won",
    ),
    "conversion_rate": MeasureDef(
        "Interested rate",
        "percent",
        ("calls",),
        "calls:read",
        "of the people who answered, those who showed interest by the end of these days",
    ),
    "goal_calls": MeasureDef(
        "Calls that reached a goal",
        "count",
        ("calls",),
        "calls:read",
        "calls that made a booking, ended on an outcome the business marked as its goal, or met "
        "their campaign's goal",
    ),
    "campaign_goal_met": MeasureDef(
        "People who met the campaign's goal",
        "count",
        ("calls",),
        "calls:read",
        "each person once per campaign, by their latest answered call; only campaigns with a goal",
    ),
    "contacts": MeasureDef(
        "People on record",
        "count",
        ("contacts",),
        "leads:read",
        "everyone called or calling whose record was made in these days",
    ),
    "callbacks": MeasureDef(
        "Call-backs booked", "count", ("callbacks",), "leads:read", "by the day they were booked"
    ),
    "callbacks_kept": MeasureDef(
        "Call-backs kept",
        "count",
        ("callbacks",),
        "leads:read",
        "of the call-backs booked in these days, those where the call took place",
    ),
    "opt_outs": MeasureDef(
        "People who asked not to be called",
        "count",
        ("calls",),
        "calls:read",
        "each person once, by the call they said it on",
    ),
    "cut_short": MeasureDef(
        "Calls cut short",
        "count",
        ("calls",),
        "calls:read",
        "calls a fault of ours ended before they came to anything",
    ),
    "not_known": MeasureDef(
        "Calls with a question the agent could not answer",
        "count",
        ("calls",),
        "calls:read",
        "among calls that have been read",
    ),
    "mistakes": MeasureDef(
        "Calls with a mistake",
        "count",
        ("calls",),
        "calls:read",
        "among calls that have been read",
    ),
    "spent": MeasureDef("Credit spent", "inr", ("spend",), "billing:read", "what left the credit"),
    "cost_per_answered": MeasureDef(
        "Cost per answered call",
        "inr",
        ("spend", "calls"),
        "billing:read",
        "credit spent divided by answered calls",
    ),
    "cost_per_lead": MeasureDef(
        "Cost per interested person",
        "inr",
        ("spend", "leads"),
        "billing:read",
        "credit spent divided by people who showed interest",
    ),
    "cost_per_goal": MeasureDef(
        "Cost per goal",
        "inr",
        ("spend", "calls"),
        "billing:read",
        "credit spent divided by calls that reached a goal",
    ),
}

DIMENSION_LABELS: Final[Mapping[Dimension, str]] = {
    "hour": "Hour of day",
    "weekday": "Weekday",
    "day": "Day",
    "week": "Week from",
    "month": "Month",
    "campaign": "Campaign",
    "line": "Inbound line",
    "agent": "Agent",
    "direction": "Direction",
    "outcome": "How the call ended",
    "stage": "Stage now",
    "list": "List",
    "language": "Language",
    "mood": "Mood",
    "source": "Where they came from",
    "owner": "Owner",
    "try": "Which call to the person",
    "detail": "Detail",
}


def permissions_of(measures: Iterable[Measure]) -> tuple[Permission, ...]:
    return tuple(dict.fromkeys(MEASURE_DEFS[m].permission for m in measures))


def sources_of(measures: Iterable[Measure]) -> tuple[Source, ...]:
    return tuple(dict.fromkeys(s for m in measures for s in MEASURE_DEFS[m].sources))


__all__ = [
    "DIMENSION_LABELS",
    "MEASURE_DEFS",
    "MeasureDef",
    "Source",
    "Unit",
    "permissions_of",
    "sources_of",
]
