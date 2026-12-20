"""Meta's Graph API for clients' WhatsApp, served over HTTP (`scripts/walk_whatsapp.py`).

It answers at `graph.facebook.com` only what Meta's own pages describe, with the fields and error
codes those pages give (the pages are named in `apps/api/whatsapp/graph.py` and `sends.py`), and
refuses a call made with a key it did not issue. Around it are the walk's controls: what Meta
holds for an account, which step fails next and how, and webhooks signed with the app secret and
posted to our real address, late, twice or badly signed. `/control/happen` is the client's own
day instead: a campaign nobody answered, a caller who booked (`tests/whatsapp_walk_world`).

It answers for AiSensy and Interakt too, only to keep what was asked of them.

A request nobody here answers is kept in `strangers`, and the walk fails on any.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import time
from typing import Any, Final

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

APP_ID: Final = os.environ.get("META_APP_ID", "2421617778451023")
APP_SECRET: Final = os.environ.get("META_APP_SECRET", "walk-app-secret")
HOOK: Final = os.environ.get("WALK_HOOK", "https://api.whyb-walk.test/hooks/v1/meta/whatsapp")
GRAPH_HOST: Final = "graph.facebook.com"
PROVIDERS: Final = ("backend.aisensy.com", "api.interakt.ai")
#: Longer than our own limit on one Graph call (`graph.GRAPH_TIMEOUT_S`).
SILENCE_S: Final = 9.0


def refusal(status: int, code: int, *, subcode: int | None = None, said: str = "") -> JSONResponse:
    error: dict[str, Any] = {"message": "walk", "type": "OAuthException", "code": code}
    if subcode is not None:
        error["error_subcode"] = subcode
    if said:
        error["error_user_msg"] = said
    return JSONResponse({"error": error}, status_code=status)


class Account:
    """One client's WhatsApp Business Account with one number, as Meta holds it."""

    def __init__(self, waba: str, number_id: str, shown: str, name: str) -> None:
        self.waba, self.number_id = waba, number_id
        self.number: dict[str, Any] = {
            "display_phone_number": shown,
            "verified_name": name,
            "name_status": "PENDING_REVIEW",
            "quality_rating": "GREEN",
            "whatsapp_business_manager_messaging_limit": "TIER_250",
            "status": "PENDING",
        }
        self.block: dict[str, int] = {}
        self.pin: str | None = None
        self.subscribed = False
        self.profile: dict[str, Any] = {}
        self.templates: dict[str, dict[str, Any]] = {}
        self.keys: set[str] = set()
        #: Names of deleted templates, which Meta gives to no new one for 30 days.
        self.deleted: set[str] = set()
        #: Every message this number took, as it was asked for, with the id we gave it.
        self.sent: list[dict[str, Any]] = []

    def health(self) -> dict[str, Any]:
        parts = []
        for kind, ident in (
            ("PHONE_NUMBER", self.number_id),
            ("WABA", self.waba),
            ("BUSINESS", "1"),
            ("APP", APP_ID),
        ):
            part: dict[str, Any] = {"entity_type": kind, "id": ident}
            part["can_send_message"] = "BLOCKED" if kind in self.block else "AVAILABLE"
            if kind in self.block:
                part["errors"] = [{"error_code": self.block[kind], "error_description": "walk"}]
            parts.append(part)
        overall = "BLOCKED" if self.block else "AVAILABLE"
        return {"can_send_message": overall, "entities": parts}


class Stand:
    def __init__(self) -> None:
        self.accounts: dict[str, Account] = {}
        #: The next answers of a step: `[status, code]`, `[status, code, words]` or `"silent"`.
        self.faults: dict[str, list[Any]] = {}
        self.strangers: list[str] = []
        self.elsewhere: list[dict[str, Any]] = []
        self.asked: list[str] = []
        self.next_id = 7000

    def made_id(self) -> str:
        self.next_id += 1
        return str(self.next_id)

    async def fault(self, step: str) -> Response | None:
        self.asked.append(step)
        waiting = self.faults.get(step)
        if not waiting:
            return None
        fault = waiting.pop(0)
        if fault == "silent":
            await asyncio.sleep(SILENCE_S)
            return JSONResponse({})
        return refusal(fault[0], fault[1], said=fault[2] if len(fault) > 2 else "")

    def holder(self, request: Request) -> Account | None:
        key = request.headers.get("authorization", "").split(" ", 1)[-1]
        return next((a for a in self.accounts.values() if key in a.keys), None)

    async def graph(self, request: Request) -> Response:
        parts = request.url.path.strip("/").split("/")[1:]
        method, query = request.method, request.query_params
        if parts == ["oauth", "access_token"]:
            return await self._exchange(query)
        if parts == ["debug_token"]:
            if failed := await self.fault("token_read"):
                return failed
            good = any(query.get("input_token") in a.keys for a in self.accounts.values())
            return JSONResponse({"data": {"is_valid": good, "expires_at": 0}})
        account = self.holder(request)
        if account is None:
            return refusal(401, 190)
        tail = parts[1] if len(parts) > 1 else ""
        if parts[0] == account.waba:
            return await self._waba(account, method, tail, request)
        if parts[0] == account.number_id:
            return await self._number(account, method, tail, request)
        if parts[0] == APP_ID and tail == "uploads" and method == "POST":
            if failed := await self.fault("picture"):
                return failed
            if query.get("file_type") not in ("image/jpeg", "image/png"):
                return refusal(400, 100, said="Upload a JPEG or PNG.")
            return JSONResponse({"id": f"upload:walk{query.get('file_length')}?sig=ARwalk"})
        if parts[0].startswith("upload:walk") and method == "POST":
            body = await request.body()
            if not request.headers.get("authorization", "").startswith("OAuth "):
                return refusal(401, 190)
            if str(len(body)) != parts[0].removeprefix("upload:walk"):
                return refusal(400, 100)
            return JSONResponse({"h": f"4::{hashlib.sha256(body).hexdigest()[:20]}"})
        for held in account.templates.values():
            if held["id"] == parts[0] and method == "GET":
                self.asked.append("template_status")
                return JSONResponse({"id": held["id"], "status": held["status"]})
            if held["id"] == parts[0] and method == "POST":
                if failed := await self.fault("template_edit"):
                    return failed
                if held["status"] not in ("APPROVED", "REJECTED", "PAUSED"):
                    return refusal(400, 100, said="This template is in review.")
                held["components"] = (await request.json())["components"]
                held["status"] = "PENDING"
                return JSONResponse({"success": True})
        self.strangers.append(f"{method} {request.url.path}")
        return refusal(404, 803)

    async def _exchange(self, query: Any) -> Response:
        if failed := await self.fault("exchange"):
            return failed
        waba = str(query.get("code", "")).removeprefix("code-")
        account = self.accounts.get(waba)
        if account is None or query.get("client_secret") != APP_SECRET:
            return refusal(400, 100)
        key = f"EAAwalk{waba}x{self.made_id()}"
        account.keys.add(key)
        return JSONResponse({"access_token": key, "token_type": "bearer"})

    async def _waba(self, account: Account, method: str, tail: str, request: Request) -> Response:
        if tail == "subscribed_apps":
            if failed := await self.fault("subscribe" if method == "POST" else "unsubscribe"):
                return failed
            account.subscribed = method == "POST"
            return JSONResponse({"success": True})
        if tail == "message_templates" and method == "GET":
            name = request.query_params.get("name")
            found = [t for t in account.templates.values() if t["name"] == name]
            return JSONResponse({"data": found})
        if tail == "message_templates" and method == "POST":
            if failed := await self.fault("template"):
                return failed
            body = await request.json()
            key = f"{body['name']}:{body['language']}"
            if body["name"] in account.deleted:
                return refusal(400, 100)
            if key in account.templates:
                return refusal(400, 100, subcode=2388024)
            account.templates[key] = {"id": self.made_id(), "status": "PENDING", **body}
            return JSONResponse({"id": account.templates[key]["id"], "status": "PENDING"})
        self.strangers.append(f"{method} {request.url.path}")
        return refusal(404, 803)

    async def _number(self, account: Account, method: str, tail: str, request: Request) -> Response:
        if tail == "" and method == "GET":
            if failed := await self.fault("phone"):
                return failed
            wanted = request.query_params.get("fields", "").split(",")
            known = {**account.number, "health_status": account.health()}
            return JSONResponse({k: known[k] for k in wanted if k in known})
        if tail == "" and method == "POST":
            account.pin = (await request.json())["pin"]
            return JSONResponse({"success": True})
        if tail == "register" and method == "POST":
            if failed := await self.fault("register"):
                return failed
            pin = (await request.json())["pin"]
            if account.pin not in (None, pin):
                return refusal(400, 133005)
            account.pin = pin
            account.number["status"] = "CONNECTED"
            return JSONResponse({"success": True})
        if tail == "messages" and method == "POST":
            return await self._message(account, await request.json())
        if tail == "whatsapp_business_profile" and method == "GET":
            if failed := await self.fault("profile_read"):
                return failed
            return JSONResponse({"data": [{**account.profile, "messaging_product": "whatsapp"}]})
        if tail == "whatsapp_business_profile" and method == "POST":
            if failed := await self.fault("profile_save"):
                return failed
            body = await request.json()
            if body.pop("messaging_product", None) != "whatsapp":
                return refusal(400, 100)
            if body.pop("profile_picture_handle", None):
                account.profile["profile_picture_url"] = "https://pps.whatsapp.net/v/walk.jpg"
            account.profile.update(body)
            return JSONResponse({"success": True})
        self.strangers.append(f"{method} {request.url.path}")
        return refusal(404, 803)

    async def _message(self, account: Account, body: dict[str, Any]) -> Response:
        template = body["template"]
        name, language = template["name"], template["language"]["code"]
        values = [p["text"] for c in template.get("components", []) for p in c["parameters"]]
        asked = {"to": body["to"], "template": name, "language": language, "values": values}
        if self.faults.get("send") == ["silent"]:
            # A message Meta took and answered too late: the person has it.
            account.sent.append({**asked, "id": f"wamid.late{self.made_id()}"})
        if failed := await self.fault("send"):
            return failed
        held = account.templates.get(f"{name}:{language}")
        if held is None or held["status"] != "APPROVED":
            return refusal(400, 132001)
        blanks = next(c["text"] for c in held["components"] if c["type"] == "BODY").count("{{")
        if blanks != len(values):
            return refusal(400, 132000)
        made = {**asked, "id": f"wamid.walk{self.made_id()}"}
        account.sent.append(made)
        return JSONResponse({"messaging_product": "whatsapp", "messages": [{"id": made["id"]}]})

    async def deliver(self, body: dict[str, Any]) -> list[int]:
        """One webhook, as Meta posts it. `at` is seconds from now; `times` repeats it."""
        payload = {
            "object": "whatsapp_business_account",
            "entry": [
                {
                    "id": body["entry"],
                    "time": int(time.time()) + int(body.get("at", 0)),
                    "changes": [{"field": body["field"], "value": body["value"]}],
                }
            ],
        }
        raw = json.dumps(payload).encode()
        secret = "somebody-else" if body.get("forged") else APP_SECRET
        digest = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
        headers = {"X-Hub-Signature-256": f"sha256={digest}", "content-type": "application/json"}
        async with httpx.AsyncClient(timeout=30) as http:
            return [
                (await http.post(HOOK, content=raw, headers=headers)).status_code
                for _ in range(int(body.get("times", 1)))
            ]


def build_stand() -> FastAPI:
    stand = Stand()
    app = FastAPI()

    @app.middleware("http")
    async def by_host(request: Request, rest: Any) -> Response:
        if request.headers.get("host", "").split(":")[0] == GRAPH_HOST:
            return await stand.graph(request)
        if (host := request.headers.get("host", "").split(":")[0]) in PROVIDERS:
            stand.elsewhere.append({"host": host, "body": await request.json()})
            return JSONResponse({"result": True, "id": stand.made_id()})
        answered: Response = await rest(request)
        return answered

    @app.post("/control/account")
    async def account(body: dict[str, Any]) -> dict[str, Any]:
        made = Account(body["waba"], body["number_id"], body["shown"], body["name"])
        stand.accounts[made.waba] = made
        return {}

    @app.post("/control/set")
    async def change(body: dict[str, Any]) -> dict[str, Any]:
        """Change what Meta holds: the number's fields, its health, its keys, its templates."""
        held = stand.accounts[body["waba"]]
        held.number.update(body.get("number", {}))
        if "block" in body:
            held.block = body["block"]
        if body.get("drop_keys"):
            held.keys.clear()
            held.subscribed = False
        for name in (*body.get("forget", []), *body.get("delete", [])):
            held.templates = {k: t for k, t in held.templates.items() if t["name"] != name}
        held.deleted = (held.deleted | set(body.get("delete", []))) - set(body.get("forget", []))
        for key, status in body.get("templates", {}).items():
            held.templates[key]["status"] = status
        return {}

    @app.post("/control/fail")
    async def fail(body: dict[str, list[Any]]) -> dict[str, Any]:
        stand.faults = body
        return {}

    @app.post("/control/event")
    async def event(body: dict[str, Any]) -> dict[str, Any]:
        return {"answers": await stand.deliver(body)}

    @app.post("/control/happen")
    async def happen(body: dict[str, Any]) -> dict[str, Any]:
        from tests import whatsapp_walk_world

        return await whatsapp_walk_world.happen(**body)

    @app.get("/control/state")
    async def state() -> dict[str, Any]:
        return {
            "strangers": stand.strangers,
            "asked": stand.asked,
            "elsewhere": stand.elsewhere,
            "accounts": {
                waba: {
                    "subscribed": a.subscribed,
                    "pin": a.pin,
                    "profile": a.profile,
                    "number": a.number,
                    "templates": a.templates,
                    "sent": a.sent,
                }
                for waba, a in stand.accounts.items()
            },
        }

    return app


if __name__ == "__main__":
    import uvicorn
    from apps.api.db.session import get_engine
    from apps.api.live.capture import install_change_capture

    # What `/control/happen` writes is announced to the open screens, as our own processes do.
    install_change_capture(get_engine())
    uvicorn.run(build_stand(), host="0.0.0.0", port=9000)
