"""HTTP API for Basera (API Gateway HTTP API, payload v2) + the hold-expiry handler for EventBridge Scheduler."""
import json
import os
import re
import uuid

import core
import seed
import store
import triage as triage_mod


def _resp(status: int, body) -> dict:
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body, default=str),
    }


def _body(event) -> dict:
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        import base64

        raw = base64.b64decode(raw).decode()
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {}


_MAP: dict = {}


def map_style_url() -> str | None:
    """Amazon Location Service v2 style URL (dark Standard style). The key is public by design: it is restricted
    to map tiles and to our own site, so the browser may see it. Looked up once per Lambda container."""
    name = os.environ.get("MAP_KEY_NAME")
    if not name:
        return None
    if "url" not in _MAP:
        try:
            import boto3

            key = boto3.client("location").describe_key(KeyName=name)["Key"]
            region = os.environ.get("AWS_REGION", "us-west-2")
            _MAP["url"] = (f"https://maps.geo.{region}.amazonaws.com/v2/styles/Standard/descriptor"
                           f"?color-scheme=Dark&key={key}")
        except Exception as e:
            print(f"[map] could not read Amazon Location key: {type(e).__name__}: {e}")
            _MAP["url"] = None
    return _MAP["url"]


def _sorted_cases() -> list[dict]:
    return sorted(store.scan_all("cases"), key=lambda c: c.get("createdAt", 0), reverse=True)


# ---------------- routes ----------------
def get_state(_event):
    return _resp(200, {
        "serverTime": core.now_ts(),
        "holdMinutes": core.hold_minutes(),
        "shelters": sorted(store.scan_all("shelters"), key=lambda s: s["name"]),
        "volunteers": sorted(store.scan_all("volunteers"), key=lambda v: v["name"]),
        "cases": _sorted_cases()[:50],
        "landmarks": [{"name": n, "lat": la, "lng": ln} for n, la, ln in seed.LANDMARKS],
        "mapStyleUrl": map_style_url(),
    })


def post_report(event):
    b = _body(event)
    text = (b.get("text") or "").strip()
    try:
        lat, lng = float(b["lat"]), float(b["lng"])
    except (KeyError, TypeError, ValueError):
        return _resp(400, {"error": "lat and lng are required"})
    if not text:
        return _resp(400, {"error": "text is required"})

    case = {
        "id": uuid.uuid4().hex[:8],
        "createdAt": core.now_ts(),
        "status": "NEW",
        "text": text[:1000],
        "reporter": (b.get("reporter") or "Volunteer")[:60],
        "lat": lat,
        "lng": lng,
        "attempt": 0,
        "timeline": [],
    }
    core.add_event(case, f"Report received from {case['reporter']}")

    result, source = triage_mod.triage(text)
    case.update(triage=result, triageSource=source)
    who = ", ".join(result["vulnerable"]) or "adult"
    by = {
        "bedrock": "Strands agent on Amazon Bedrock",
        "gemini": "Strands agent (Gemini; Bedrock quota pending)",
    }.get(source.split(":")[0], "rules fallback (LLM unavailable)")
    core.add_event(case, f"Triaged by {by}: {result['urgency'].upper()} — {result['people']} person(s), {who}")

    core.place_case(case)
    store.put("cases", case)
    return _resp(201, case)


def post_accept(event, case_id):
    if not store.transition_case(case_id, "HELD", "CONFIRMED"):
        case = store.get("cases", case_id)
        return _resp(409, {"error": f"case is {case['status'] if case else 'missing'}; the hold may have expired", "case": case})
    case = store.get("cases", case_id)
    core.add_event(case, f"{case.get('volunteerName') or 'Volunteer'} confirmed — on the way to {case.get('shelterName')}", "success")
    case["status"] = "CONFIRMED"
    store.put("cases", case)
    return _resp(200, case)


def post_resolve(event, case_id):
    if not store.transition_case(case_id, "CONFIRMED", "RESOLVED"):
        case = store.get("cases", case_id)
        return _resp(409, {"error": f"case is {case['status'] if case else 'missing'}", "case": case})
    case = store.get("cases", case_id)
    if case.get("volunteerId"):
        store.free_volunteer(case["volunteerId"])
    core.add_event(case, f"Checked in at {case.get('shelterName')} — safe for the night", "success")
    case.update(status="RESOLVED", resolvedAt=core.now_ts())
    store.put("cases", case)
    return _resp(200, case)


def post_expire_now(event, case_id):
    """Demo helper: expire a hold immediately instead of waiting for the timer (same code path as the timer)."""
    if not _demo_ok(event):
        return _resp(403, {"error": "bad demo key"})
    case = store.get("cases", case_id)
    if not case:
        return _resp(404, {"error": "no such case"})
    updated = core.expire_hold(case_id, int(case.get("attempt", 0)))
    return _resp(200 if updated else 409, updated or {"error": f"case is {case['status']}, not HELD"})


def post_beds(event, shelter_id):
    b = _body(event)
    try:
        beds = int(b["bedsFree"])
    except (KeyError, TypeError, ValueError):
        return _resp(400, {"error": "bedsFree (integer) is required"})
    if beds < 0:
        return _resp(400, {"error": "bedsFree cannot be negative"})
    updated = store.set_beds(shelter_id, beds, core.now_ts())
    return _resp(200, updated) if updated else _resp(400, {"error": "unknown shelter or more beds than its capacity"})


def _demo_ok(event) -> bool:
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    return headers.get("x-demo-key") == os.environ.get("DEMO_KEY", "change-me")


def post_reset(event):
    if not _demo_ok(event):
        return _resp(403, {"error": "bad demo key"})
    now = core.now_ts()
    for kind in ("cases", "shelters", "volunteers"):
        store.wipe(kind)
    for s in seed.shelter_items(now):
        store.put("shelters", s)
    for v in seed.volunteer_items():
        store.put("volunteers", v)
    return _resp(200, {"ok": True, "shelters": len(seed.SHELTERS), "volunteers": len(seed.VOLUNTEERS)})


ROUTES = [
    ("GET", r"^/state$", get_state),
    ("POST", r"^/reports$", post_report),
    ("POST", r"^/cases/([\w-]+)/accept$", post_accept),
    ("POST", r"^/cases/([\w-]+)/resolve$", post_resolve),
    ("POST", r"^/cases/([\w-]+)/expire$", post_expire_now),
    ("POST", r"^/shelters/([\w-]+)/beds$", post_beds),
    ("POST", r"^/admin/reset$", post_reset),
]


def api_handler(event, _context=None):
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = (event.get("rawPath") or "/").rstrip("/") or "/"
    if method == "OPTIONS":
        return _resp(204, {})
    if path in ("/", "/health"):
        return _resp(200, {"ok": True, "service": "basera"})
    for m, pattern, fn in ROUTES:
        match = re.match(pattern, path)
        if match and m == method:
            try:
                return fn(event, *match.groups())
            except Exception as e:
                print(f"[api] {method} {path} failed: {type(e).__name__}: {e}")
                return _resp(500, {"error": "internal error", "detail": type(e).__name__})
    return _resp(404, {"error": f"no route for {method} {path}"})


def release_handler(event, context=None):
    """Invoked by EventBridge Scheduler: {"caseId": "...", "attempt": n}."""
    if context is not None and not os.environ.get("RELEASE_FUNCTION_ARN"):
        os.environ["RELEASE_FUNCTION_ARN"] = context.invoked_function_arn  # lets a re-routed case schedule its next expiry
    case = core.expire_hold(event["caseId"], int(event["attempt"]))
    print(json.dumps({"released": bool(case), "caseId": event["caseId"], "attempt": event["attempt"]}))
    return {"released": bool(case)}
