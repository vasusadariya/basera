"""Matching logic: which shelter, which volunteer, and the timeline that explains every decision."""
import json
import math
import os
from datetime import datetime, timezone

import store

STALE_AFTER_MIN = 360  # a bed count older than 6 hours is barely trusted
STALE_PENALTY_KM = 6  # a fully stale count "costs" as much as driving 6 extra km


def now_ts() -> int:
    return int(datetime.now(timezone.utc).timestamp())


def hold_minutes() -> int:
    return int(os.environ.get("HOLD_MINUTES", "20"))


def haversine_km(lat1, lng1, lat2, lng2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def freshness(age_min: float) -> float:
    """1.0 = just updated, 0.2 = six hours or older."""
    return max(0.2, 1 - age_min / STALE_AFTER_MIN)


def required_groups(triage: dict) -> set[str]:
    """Which groups the shelter must accept. An uncle with a child needs a family shelter, not a women & children one."""
    vulnerable = set(triage.get("vulnerable") or [])
    req = set()
    if "child" in vulnerable:
        req.add("children")
    if "woman" in vulnerable:
        req.add("women")
    if triage.get("adult_men") or not req:
        req.add("men")
    return req


def rank_shelters(shelters: list[dict], lat: float, lng: float, triage: dict, now: int, exclude=()) -> list[dict]:
    """Score = distance + a penalty for stale bed counts. A fresh shelter 3 km away beats a 5-hour-old count 1 km away."""
    need = required_groups(triage)
    ranked = []
    for s in shelters:
        if s["id"] in exclude or s.get("bedsFree", 0) < max(1, int(triage.get("people") or 1)):
            continue
        if not need.issubset(set(s.get("accepts", []))):
            continue
        dist = haversine_km(lat, lng, s["lat"], s["lng"])
        age_min = max(0, (now - s.get("updatedAt", now)) / 60)
        score = dist + (1 - freshness(age_min)) * STALE_PENALTY_KM
        ranked.append({"shelter": s, "distanceKm": round(dist, 2), "ageMin": round(age_min), "score": round(score, 2)})
    ranked.sort(key=lambda r: r["score"])
    return ranked


def rank_volunteers(volunteers: list[dict], lat: float, lng: float, triage: dict, exclude=()) -> list[dict]:
    wants_blanket = "blanket" in (triage.get("needs") or [])
    ranked = []
    for v in volunteers:
        if v["id"] in exclude or v.get("status") != "AVAILABLE":
            continue
        dist = haversine_km(lat, lng, v["lat"], v["lng"])
        penalty = 3 if wants_blanket and not v.get("hasBlankets") else 0
        ranked.append({"volunteer": v, "distanceKm": round(dist, 2), "score": dist + penalty})
    ranked.sort(key=lambda r: r["score"])
    return ranked


def add_event(case: dict, msg: str, kind: str = "info") -> None:
    case.setdefault("timeline", []).append({"t": now_ts(), "msg": msg, "kind": kind})


def _fmt_age(age_min: int) -> str:
    return f"{age_min} min ago" if age_min < 90 else f"{age_min // 60} h ago"


def place_case(case: dict, schedule=True) -> dict:
    """Lock a bed and a volunteer for a case. Mutates and returns the case."""
    now = now_ts()
    exclude_s = set(case.get("excludedShelters", []))
    exclude_v = set(case.get("excludedVolunteers", []))
    triage = case["triage"]
    beds = max(1, int(triage.get("people") or 1))

    # explain the choice: nearer shelters that were skipped, and why
    shelters_now = store.scan_all("shelters")
    need = required_groups(triage)
    by_distance = sorted(
        (s for s in shelters_now if s["id"] not in exclude_s),
        key=lambda s: haversine_km(case["lat"], case["lng"], s["lat"], s["lng"]),
    )
    skipped_notes = []
    for s in by_distance[:3]:
        d = round(haversine_km(case["lat"], case["lng"], s["lat"], s["lng"]), 2)
        if s.get("bedsFree", 0) < beds:
            skipped_notes.append(f"{s['name']} ({d} km): " + ("full" if s.get("bedsFree", 0) <= 0
                                                              else f"only {s['bedsFree']} bed(s) for {beds} people"))
        elif not need.issubset(set(s.get("accepts", []))):
            skipped_notes.append(f"{s['name']} ({d} km): doesn't take {', '.join(sorted(need - set(s.get('accepts', []))))}")
        else:
            break  # the nearest usable shelter; nothing more to explain
    for note in skipped_notes[:2]:
        add_event(case, f"Skipped {note}", "warn")

    held = None
    for cand in rank_shelters(shelters_now, case["lat"], case["lng"], triage, now, exclude_s)[:8]:
        s = cand["shelter"]
        if store.hold_bed(s["id"], beds):
            held = cand
            what = "Bed" if beds == 1 else f"{beds} beds"
            add_event(
                case,
                f"{what} locked at {s['name']} — {cand['distanceKm']} km away, count updated {_fmt_age(cand['ageMin'])}",
                "success",
            )
            break
        add_event(case, f"Beds at {s['name']} were just taken by another case — trying the next shelter", "warn")

    if not held:
        case.update(status="WAITLIST", shelterId=None, shelterName=None, holdExpiresAt=None)
        add_event(case, "No shelter with a free bed matches this case — on the waitlist; coordinator alerted", "error")
        return case

    s = held["shelter"]
    case.update(
        bedsHeld=beds,
        shelterId=s["id"], shelterName=s["name"], shelterLat=s["lat"], shelterLng=s["lng"],
        shelterDistanceKm=held["distanceKm"],
    )

    volunteer = None
    for cand in rank_volunteers(store.scan_all("volunteers"), case["lat"], case["lng"], triage, exclude_v)[:8]:
        if store.claim_volunteer(cand["volunteer"]["id"], case["id"]):
            volunteer = cand
            break

    if volunteer:
        v = volunteer["volunteer"]
        case.update(volunteerId=v["id"], volunteerName=v["name"], volunteerDistanceKm=volunteer["distanceKm"])
        add_event(
            case,
            f"{v['name']} assigned — {volunteer['distanceKm']} km away" + (", carrying blankets" if v.get("hasBlankets") else ""),
            "success",
        )
    else:
        case.update(volunteerId=None, volunteerName=None)
        add_event(case, "No volunteer free right now — coordinator alerted", "warn")

    case["attempt"] = int(case.get("attempt", 0)) + 1
    case["holdExpiresAt"] = now + hold_minutes() * 60
    case["status"] = "HELD"
    add_event(case, f"Held for {hold_minutes()} min — waiting for the volunteer to confirm")
    if schedule:
        schedule_release(case)
    return case


def schedule_release(case: dict) -> None:
    """One-time EventBridge Scheduler job that fires when the hold expires."""
    fn_arn, role_arn = os.environ.get("RELEASE_FUNCTION_ARN"), os.environ.get("SCHEDULER_ROLE_ARN")
    if not fn_arn or not role_arn or os.environ.get("DISABLE_SCHEDULER") == "1":
        return
    import boto3

    at = datetime.fromtimestamp(case["holdExpiresAt"], tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    try:
        boto3.client("scheduler").create_schedule(
            Name=f"basera-{case['id']}-{case['attempt']}",
            ScheduleExpression=f"at({at})",
            ScheduleExpressionTimezone="UTC",
            FlexibleTimeWindow={"Mode": "OFF"},
            ActionAfterCompletion="DELETE",
            Target={
                "Arn": fn_arn,
                "RoleArn": role_arn,
                "Input": json.dumps({"caseId": case["id"], "attempt": case["attempt"]}),
            },
        )
    except Exception as e:  # never fail the dispatch because the timer could not be set
        print(f"[schedule_release] failed for {case['id']}: {e}")
        add_event(case, "Auto-expiry timer could not be set — coordinator should watch this hold", "warn")


def expire_hold(case_id: str, attempt: int) -> dict | None:
    """Hold timed out: give the bed and volunteer back, then re-route to the next best shelter."""
    if not store.transition_case(case_id, "HELD", "REROUTING", extra_condition_attempt=attempt):
        return None  # already confirmed, resolved, or a newer hold exists
    case = store.get("cases", case_id)
    if case.get("shelterId"):
        store.release_bed(case["shelterId"], int(case.get("bedsHeld") or 1))
        case.setdefault("excludedShelters", []).append(case["shelterId"])
    if case.get("volunteerId"):
        store.free_volunteer(case["volunteerId"])
        case.setdefault("excludedVolunteers", []).append(case["volunteerId"])
    add_event(case, f"Not confirmed within {hold_minutes()} min — beds at {case.get('shelterName')} released, re-routing", "warn")
    place_case(case)
    store.put("cases", case)
    return case
