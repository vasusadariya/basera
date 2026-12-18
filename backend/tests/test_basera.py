"""Local tests with moto (no AWS account needed): cd backend && pip install -r tests/requirements.txt && pytest -q"""
import json
import os
import sys
import threading

import boto3
import pytest
from moto import mock_aws

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

os.environ.update(
    AWS_DEFAULT_REGION="us-west-2", AWS_REGION="us-west-2",
    AWS_ACCESS_KEY_ID="test", AWS_SECRET_ACCESS_KEY="test",
    SHELTERS_TABLE="shelters", CASES_TABLE="cases", VOLUNTEERS_TABLE="volunteers",
    DEMO_KEY="k", TRIAGE_MODE="rules", DISABLE_SCHEDULER="1", HOLD_MINUTES="20",
)

import app  # noqa: E402
import core  # noqa: E402
import store  # noqa: E402
import triage  # noqa: E402

MOOLCHAND = (28.5645, 77.2345)
AIIMS = (28.5675, 77.2095)


def call(method, path, body=None, headers=None):
    ev = {"requestContext": {"http": {"method": method}}, "rawPath": path,
          "body": json.dumps(body) if body is not None else None, "headers": headers or {}}
    r = app.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


@pytest.fixture(autouse=True)
def aws():
    with mock_aws():
        ddb = boto3.resource("dynamodb", region_name="us-west-2")
        for name in ("shelters", "cases", "volunteers"):
            ddb.create_table(TableName=name, BillingMode="PAY_PER_REQUEST",
                             AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}],
                             KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}])
        store._ddb = None
        assert call("POST", "/admin/reset", headers={"x-demo-key": "k"})[0] == 200
        yield


def report(text, where=MOOLCHAND):
    return call("POST", "/reports", {"text": text, "lat": where[0], "lng": where[1], "reporter": "Test"})


def test_reset_requires_key():
    assert call("POST", "/admin/reset")[0] == 403


def test_rules_triage_hinglish():
    t = triage.triage_with_rules("Moolchand flyover ke neeche ek budhe uncle aur ek bachcha so rahe hain, kambal nahi hai")
    assert set(t["vulnerable"]) >= {"elderly", "child"}
    assert t["urgency"] == "critical"
    assert "blanket" in t["needs"]
    assert t["people"] == 2


def test_child_goes_to_family_shelter_and_gets_blanket_volunteer():
    code, case = report("flyover ke neeche ek bachcha akela so raha hai, kambal nahi")
    assert code == 201 and case["status"] == "HELD"
    assert case["shelterId"] == "s-moolchand"  # nearest shelter that accepts children
    vol = store.get("volunteers", case["volunteerId"])
    assert vol["hasBlankets"] and vol["status"] == "BUSY"


def test_stale_count_loses_to_fresh_count():
    # AIIMS shelter is right there but its count is 5 hours old; a fresher shelter should win
    code, case = report("ek aadmi AIIMS gate ke bahar so raha hai", where=AIIMS)
    assert case["shelterId"] != "s-aiims"


def test_last_bed_race_exactly_one_winner():
    # Moolchand has exactly 1 bed. Fire 6 concurrent child reports; only one may get it.
    results = []

    def go():
        results.append(report("ek bachcha thand mein kaanp raha hai")[1])

    threads = [threading.Thread(target=go) for _ in range(6)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    at_moolchand = [c for c in results if c.get("shelterId") == "s-moolchand"]
    assert len(at_moolchand) == 1
    assert store.get("shelters", "s-moolchand")["bedsFree"] == 0
    # nobody was double-booked anywhere
    for s in store.scan_all("shelters"):
        assert s["bedsFree"] >= 0


def test_sequential_last_bed_shows_retry_in_timeline():
    report("ek bachcha akela hai")  # takes Moolchand's only bed
    _, second = report("ek bachcha akela hai")
    assert second["shelterId"] != "s-moolchand"


def test_accept_then_resolve_frees_volunteer():
    _, case = report("ek budhi amma footpath par, kambal nahi")
    code, c = call("POST", f"/cases/{case['id']}/accept")
    assert code == 200 and c["status"] == "CONFIRMED"
    code, c = call("POST", f"/cases/{case['id']}/resolve")
    assert code == 200 and c["status"] == "RESOLVED"
    assert store.get("volunteers", case["volunteerId"])["status"] == "AVAILABLE"


def test_expiry_releases_bed_and_reroutes():
    _, case = report("ek bachcha akela hai")
    first_shelter, first_vol = case["shelterId"], case["volunteerId"]
    beds_before = store.get("shelters", first_shelter)["bedsFree"]
    code, c = call("POST", f"/cases/{case['id']}/expire", headers={"x-demo-key": "k"})
    assert code == 200 and c["status"] == "HELD"
    assert c["shelterId"] != first_shelter and c["volunteerId"] != first_vol
    assert store.get("shelters", first_shelter)["bedsFree"] == beds_before + 1  # bed given back
    assert store.get("volunteers", first_vol)["status"] == "AVAILABLE"


def test_accept_after_expiry_is_rejected_and_stale_timer_is_ignored():
    _, case = report("ek aadmi so raha hai")
    call("POST", f"/cases/{case['id']}/expire", headers={"x-demo-key": "k"})
    # the old timer (attempt 1) firing late must do nothing
    assert core.expire_hold(case["id"], 1) is None
    # accepting the new hold works
    assert call("POST", f"/cases/{case['id']}/accept")[0] == 200
    # expiring after confirmation does nothing
    assert core.expire_hold(case["id"], 2) is None


def test_shelter_bed_update_and_capacity_guard():
    assert call("POST", "/shelters/s-jama/beds", {"bedsFree": 3})[0] == 200
    assert store.get("shelters", "s-jama")["bedsFree"] == 3
    assert call("POST", "/shelters/s-jama/beds", {"bedsFree": 999})[0] == 400


def test_state_endpoint():
    code, s = call("GET", "/state")
    assert code == 200 and len(s["shelters"]) == 8 and len(s["volunteers"]) == 6 and s["landmarks"]


def test_waitlist_when_no_beds():
    for sid in ("s-moolchand", "s-nizamuddin", "s-lodhi", "s-pushta"):
        call("POST", f"/shelters/{sid}/beds", {"bedsFree": 0})
    _, case = report("ek bachcha akela hai")
    assert case["status"] == "WAITLIST"


def test_agent_failure_falls_back_to_rules(monkeypatch):
    monkeypatch.setenv("TRIAGE_MODE", "agent")
    monkeypatch.setattr(triage, "triage_with_agent", lambda text: (_ for _ in ()).throw(RuntimeError("429 quota")))
    result, source = triage.triage("ek bachcha akela hai")
    assert source == "rules-fallback" and "child" in result["vulnerable"]


def test_agent_timeout_falls_back_to_rules(monkeypatch):
    import time
    monkeypatch.setenv("TRIAGE_MODE", "agent")
    monkeypatch.setenv("AGENT_TIMEOUT_S", "0.5")
    monkeypatch.setattr(triage, "triage_with_agent", lambda text: time.sleep(3))
    t0 = time.time()
    result, source = triage.triage("ek budhi amma")
    assert source == "rules-fallback" and time.time() - t0 < 2


def test_two_people_lock_two_beds_and_release_both():
    before = store.get("shelters", "s-pushta")["bedsFree"]
    # Moolchand has 1 bed, so 2 people must go to the next family shelter with >= 2 beds
    _, case = report("ek budhe uncle aur ek bachcha so rahe hain, kambal nahi hai")
    assert case["triage"]["people"] == 2 and case["bedsHeld"] == 2
    assert case["shelterId"] == "s-nizamuddin"
    sid = case["shelterId"]
    held = store.get("shelters", sid)["bedsFree"]
    call("POST", f"/cases/{case['id']}/expire", headers={"x-demo-key": "k"})
    assert store.get("shelters", sid)["bedsFree"] == held + 2


def test_man_with_child_goes_to_family_shelter_not_women_only():
    _, case = report("ek budhe uncle aur ek bachcha so rahe hain")
    s = store.get("shelters", case["shelterId"])
    assert {"men", "children"} <= set(s["accepts"])


def test_child_alone_can_use_women_and_children_shelter():
    t = triage.triage_with_rules("ek bachcha akela hai")
    assert t["adult_men"] is False
    assert core.required_groups(t) == {"children"}


def test_cross_account_session_uses_sts(monkeypatch):
    monkeypatch.setenv("BEDROCK_ROLE_ARN", "arn:aws:iam::123456789012:role/basera-bedrock-invoker")
    monkeypatch.setenv("BEDROCK_EXTERNAL_ID", "basera-hackops")
    triage._SESSION.update(session=None, expires=0.0)
    s = triage.bedrock_session()
    assert s is not None and s.get_credentials().token  # temporary STS credentials
    assert triage.bedrock_session() is s  # cached
    monkeypatch.delenv("BEDROCK_ROLE_ARN")
    triage._SESSION.update(session=None, expires=0.0)
    assert triage.bedrock_session() is None


def test_provider_chain_falls_through_to_second_provider(monkeypatch):
    calls = []

    def fake_run(model, text):
        calls.append(model)
        if model == "BEDROCK":
            raise RuntimeError("ThrottlingException: Too many tokens per day")
        return triage._clean({"people": 2, "vulnerable": ["child"], "urgency": "critical", "needs": ["blanket"],
                              "landmark": "flyover", "summary_en": "x", "adult_men": True})

    monkeypatch.setattr(triage, "providers", lambda: [("bedrock", "claude", lambda: "BEDROCK"),
                                                      ("gemini", "gemini-x", lambda: "GEMINI")])
    monkeypatch.setattr(triage, "run_agent", fake_run)
    result, source = triage.triage_with_agent("ek bachcha")
    assert calls == ["BEDROCK", "GEMINI"] and source == "gemini:gemini-x" and result["people"] == 2


def test_providers_skip_gemini_without_key(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("LLM_PROVIDERS", "bedrock,gemini")
    assert [p[0] for p in triage.providers()] == ["bedrock"]
    monkeypatch.setenv("GEMINI_API_KEY", "k")
    assert [p[0] for p in triage.providers()] == ["bedrock", "gemini"]


def test_full_report_uses_agent_source_when_available(monkeypatch):
    monkeypatch.setenv("TRIAGE_MODE", "agent")
    monkeypatch.setattr(triage, "triage_with_agent", lambda text: (
        triage._clean({"people": 1, "vulnerable": ["elderly"], "urgency": "high", "needs": ["blanket"],
                       "landmark": "AIIMS", "summary_en": "Elderly man without a blanket.", "adult_men": True}),
        "gemini:gemini-2.5-flash"))
    _, case = report("ek budhe baba AIIMS ke bahar")
    assert case["triageSource"] == "gemini:gemini-2.5-flash"
    assert any("Gemini" in e["msg"] for e in case["timeline"])


def test_safety_guard_fixes_llm_missing_adult_man(monkeypatch):
    # exactly what Gemini returned on Dec 18: uncle + child, but adult_men=False
    llm = triage._clean({"people": 2, "vulnerable": ["child", "elderly"], "urgency": "critical",
                         "needs": ["blanket", "shelter_bed"], "landmark": "Moolchand flyover ke neeche",
                         "summary_en": "An elderly man and a child are sleeping under Moolchand flyover.",
                         "adult_men": False})
    text = "Moolchand flyover ke neeche ek budhe uncle aur ek bachcha so rahe hain, kambal nahi hai"
    out = triage.apply_safety_guards(llm, text)
    assert out["adult_men"] is True and core.required_groups(out) == {"men", "children"}
    assert out["summary_en"] == llm["summary_en"] and out["people"] == 2  # LLM wording and count kept


def test_safety_guard_raises_urgency_never_lowers():
    llm = triage._clean({"people": 1, "vulnerable": [], "urgency": "normal", "needs": ["shelter_bed"],
                         "landmark": "", "summary_en": "A man sleeping outside.", "adult_men": True})
    out = triage.apply_safety_guards(llm, "ek aadmi thand se kaanp raha hai")
    assert out["urgency"] == "critical"
    llm2 = dict(llm, urgency="critical")
    assert triage.apply_safety_guards(llm2, "ek aadmi so raha hai")["urgency"] == "critical"


def test_agent_path_end_to_end_with_guard(monkeypatch):
    monkeypatch.setenv("TRIAGE_MODE", "agent")
    monkeypatch.setattr(triage, "triage_with_agent", lambda text: (
        triage._clean({"people": 2, "vulnerable": ["child", "elderly"], "urgency": "critical",
                       "needs": ["blanket"], "landmark": "flyover", "summary_en": "Elderly man and child.",
                       "adult_men": False}), "gemini:gemini-3.5-flash-lite"))
    _, case = report("ek budhe uncle aur ek bachcha so rahe hain")
    s = store.get("shelters", case["shelterId"])
    assert {"men", "children"} <= set(s["accepts"])


def test_map_style_url_from_amazon_location(monkeypatch):
    import types
    app._MAP.clear()
    monkeypatch.delenv("MAP_KEY_NAME", raising=False)
    assert app.map_style_url() is None
    monkeypatch.setenv("MAP_KEY_NAME", "basera-map")
    fake = types.SimpleNamespace(describe_key=lambda KeyName: {"Key": "v1.public.abc"})
    monkeypatch.setattr(boto3, "client", lambda name, **kw: fake if name == "location" else None)
    url = app.map_style_url()
    assert url.startswith("https://maps.geo.us-west-2.amazonaws.com/v2/styles/Standard/descriptor")
    assert "color-scheme=Dark" in url and url.endswith("key=v1.public.abc")
    app._MAP.clear()


def test_state_survives_missing_map_key(monkeypatch):
    app._MAP.clear()
    monkeypatch.setenv("MAP_KEY_NAME", "basera-map")
    def boom(name, **kw):
        raise RuntimeError("AccessDenied")
    monkeypatch.setattr(boto3, "client", boom)
    code, s = call("GET", "/state")
    assert code == 200 and s["mapStyleUrl"] is None
    app._MAP.clear()


def test_quota_block_is_skipped_for_a_while(monkeypatch):
    import time
    triage._SKIP_UNTIL.clear()
    calls = []

    def fake_run(model, text):
        calls.append(model)
        if model == "B":
            raise RuntimeError("ThrottlingException: Too many tokens per day, please wait")
        return triage._clean({"people": 1, "vulnerable": [], "urgency": "normal", "needs": [], "landmark": "",
                              "summary_en": "x", "adult_men": True})

    monkeypatch.setattr(triage, "providers", lambda: [("bedrock", "c", lambda: "B"), ("gemini", "g", lambda: "G")])
    monkeypatch.setattr(triage, "run_agent", fake_run)
    triage.triage_with_agent("x")
    triage.triage_with_agent("y")
    assert calls == ["B", "G", "G"]  # Bedrock tried once, then skipped
    triage._SKIP_UNTIL["bedrock"] = time.time() - 1  # skip window over -> retried
    triage.triage_with_agent("z")
    assert calls[-2:] == ["B", "G"]
    triage._SKIP_UNTIL.clear()


def test_timeline_explains_skipped_nearer_shelter():
    report("ek bachcha akela hai")  # takes Moolchand's only bed
    _, second = report("ek bachcha akela hai")
    msgs = [e["msg"] for e in second["timeline"]]
    assert any(m.startswith("Skipped Moolchand Family Shelter") and "full" in m for m in msgs)


def test_timeline_explains_group_mismatch():
    _, case = report("ek aadmi so raha hai", where=(28.5910, 77.2270))  # standing at the women & children shelter
    assert any("Lodhi Road" in e["msg"] and "doesn't take men" in e["msg"] for e in case["timeline"])
