"""The weather from Open-Meteo's paid service (`WeatherSource`).

open-meteo.com/en/docs and /en/docs/geocoding-api, read 20 Dec 2026. A key is answered on the
`customer-` hosts; the free hosts are for non-commercial use only (open-meteo.com/en/terms). The
data is CC BY 4.0, whose credit a call cannot show, so it stands on a public page of ours
(`runbooks/live-facts.md`).
"""

from __future__ import annotations

from typing import Any, Final

from apps.api.public_lookup.http import ask
from apps.api.public_lookup.sources import Forecast, SourceError

GEOCODING_URL: Final = "https://customer-geocoding-api.open-meteo.com"
FORECAST_URL: Final = "https://customer-api.open-meteo.com"
_DAYS: Final = 3

#: WMO weather codes as the forecast documentation groups them: the first code of each group.
_SKY: Final[tuple[tuple[int, str], ...]] = (
    (0, "clear"),
    (1, "partly cloudy"),
    (3, "cloudy"),
    (45, "foggy"),
    (51, "drizzling"),
    (61, "raining"),
    (71, "snowing"),
    (80, "rain showers"),
    (85, "snow showers"),
    (95, "thunderstorms"),
)


def _sky(code: Any) -> str:
    if not isinstance(code, int):
        return ""
    return next((words for first, words in reversed(_SKY) if code >= first), "")


def _whole(value: Any) -> str | None:
    return str(round(value)) if isinstance(value, int | float) else None


def _named(place: dict[str, Any]) -> str:
    """The place with its district and state: many villages share one name."""
    parts = [place.get(key) for key in ("name", "admin2", "admin1", "country")]
    return ", ".join(dict.fromkeys(str(part) for part in parts if part))


def _now(current: Any) -> str:
    if not isinstance(current, dict) or (warm := _whole(current.get("temperature_2m"))) is None:
        return ""
    sky = _sky(current.get("weather_code"))
    return f"Now: {warm} degrees Celsius{f', {sky}' if sky else ''}."


def _days(daily: Any) -> list[str]:
    if not isinstance(daily, dict) or not isinstance(daily.get("time"), list):
        return []

    def at(name: str, day: int) -> Any:
        values = daily.get(name)
        return values[day] if isinstance(values, list) and day < len(values) else None

    told: list[str] = []
    for day, when in enumerate(daily["time"][:_DAYS]):
        low, high = (_whole(at(f"temperature_2m_{end}", day)) for end in ("min", "max"))
        rain = _whole(at("precipitation_probability_max", day))
        parts = [
            _sky(at("weather_code", day)),
            f"{low} to {high} degrees" if low is not None and high is not None else "",
            f"chance of rain {rain} percent" if rain is not None else "",
        ]
        if any(parts):
            told.append(f"{when}: {', '.join(part for part in parts if part)}.")
    return told


class OpenMeteo:
    def __init__(
        self, key: str, *, geocoding_url: str = GEOCODING_URL, forecast_url: str = FORECAST_URL
    ) -> None:
        self._key = key
        self._geocoding_url = geocoding_url
        self._forecast_url = forecast_url

    async def _where(self, place: str) -> dict[str, Any] | None:
        for country in ({"countryCode": "IN"}, {}):
            answer = await ask(
                self._geocoding_url,
                "/v1/search",
                params={"name": place, "count": 1, "apikey": self._key, **country},
            )
            found = answer.get("results")
            if isinstance(found, list) and found and isinstance(found[0], dict):
                return found[0]
        return None

    async def forecast(self, place: str) -> Forecast | None:
        where = await self._where(place)
        if where is None:
            return None
        answer = await ask(
            self._forecast_url,
            "/v1/forecast",
            params={
                "latitude": str(where.get("latitude")),
                "longitude": str(where.get("longitude")),
                "current": "temperature_2m,weather_code",
                "daily": "weather_code,temperature_2m_max,temperature_2m_min,"
                "precipitation_probability_max",
                "forecast_days": _DAYS,
                "timezone": "auto",
                "apikey": self._key,
            },
        )
        told = " ".join(part for part in (_now(answer.get("current")), *_days(answer.get("daily"))))
        if not told.strip():
            raise SourceError("no_weather_in_the_answer")
        return Forecast(place=_named(where), text=told.strip())


__all__ = ["FORECAST_URL", "GEOCODING_URL", "OpenMeteo"]
