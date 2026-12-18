"""Turn a volunteer's messy Hinglish report into a structured case.

Primary: a Strands agent that must call the typed `submit_triage` tool, on Amazon Bedrock first and
(optionally) Gemini second, so a new-account Bedrock quota block doesn't take the agent away.
Last resort: keyword rules, so no outage ever stops a dispatch.
"""
import os
import re

VULNERABLE = {"child", "elderly", "woman", "sick", "disabled"}
NEEDS = {"blanket", "shelter_bed", "medical", "food"}
URGENCY = {"critical", "high", "normal"}

SYSTEM_PROMPT = """You are the intake triage agent for Basera, a night-shelter dispatch service used by
volunteers during North Indian cold waves. Volunteers write short reports at night, often in Hinglish
(Hindi written in Latin script), sometimes in English or Devanagari.

Read the report and call the tool `submit_triage` exactly once. Use only facts in the report; never invent.
- people: how many people need shelter (default 1 if unclear)
- vulnerable: any of child, elderly, woman, sick, disabled
- adult_men: true if any adult man is in the group (uncle, aadmi, dada, bhai...), else false
- urgency: critical (child, sick, injured, unconscious, shivering badly), high (elderly, woman alone,
  no blanket), otherwise normal
- needs: any of blanket, shelter_bed, medical, food (shelter_bed is almost always needed)
- landmark: the place described in the report, as written
- summary_en: one short English sentence for the coordinator
After calling the tool, reply with just: done"""


def _clean(result: dict) -> dict:
    vulnerable = [v for v in (result.get("vulnerable") or []) if v in VULNERABLE]
    needs = [n for n in (result.get("needs") or []) if n in NEEDS] or ["shelter_bed"]
    urgency = result.get("urgency") if result.get("urgency") in URGENCY else "high"
    try:
        people = max(1, min(20, int(result.get("people") or 1)))
    except (TypeError, ValueError):
        people = 1
    return {
        "adult_men": bool(result.get("adult_men")),
        "people": people,
        "vulnerable": sorted(set(vulnerable)),
        "urgency": urgency,
        "needs": sorted(set(needs)),
        "landmark": (result.get("landmark") or "").strip()[:120],
        "summary_en": (result.get("summary_en") or "").strip()[:240],
    }


_SESSION = {"session": None, "expires": 0.0}


def bedrock_session():
    """Optional cross-account Bedrock: if BEDROCK_ROLE_ARN is set, assume that role (in a teammate's account with
    Bedrock quota) using short-lived STS credentials. Cached until 2 minutes before they expire."""
    role = os.environ.get("BEDROCK_ROLE_ARN", "").strip()
    if not role:
        return None
    import time

    import boto3

    if _SESSION["session"] is not None and time.time() < _SESSION["expires"]:
        return _SESSION["session"]
    kwargs = {"RoleArn": role, "RoleSessionName": "basera-triage", "DurationSeconds": 900}
    if os.environ.get("BEDROCK_EXTERNAL_ID"):
        kwargs["ExternalId"] = os.environ["BEDROCK_EXTERNAL_ID"]
    creds = boto3.client("sts").assume_role(**kwargs)["Credentials"]
    _SESSION["session"] = boto3.Session(
        aws_access_key_id=creds["AccessKeyId"],
        aws_secret_access_key=creds["SecretAccessKey"],
        aws_session_token=creds["SessionToken"],
        region_name=os.environ.get("BEDROCK_REGION") or os.environ.get("AWS_REGION", "us-west-2"),
    )
    _SESSION["expires"] = time.time() + 780
    return _SESSION["session"]


def _bedrock_model():
    from strands.models import BedrockModel

    session = bedrock_session()
    where = {"boto_session": session} if session else {
        "region_name": os.environ.get("BEDROCK_REGION") or os.environ.get("AWS_REGION", "us-west-2")
    }
    return BedrockModel(
        model_id=os.environ.get("MODEL_ID", "global.anthropic.claude-sonnet-4-6"),
        temperature=0,
        max_tokens=600,
        **where,
    )


def _gemini_model():
    from strands.models.gemini import GeminiModel

    return GeminiModel(
        client_args={"api_key": os.environ["GEMINI_API_KEY"]},
        model_id=os.environ.get("GEMINI_MODEL_ID", "gemini-3.5-flash-lite"),
        params={"temperature": 0, "max_output_tokens": 600},
    )


def providers():
    """LLM providers to try, in order. Bedrock first: it takes over automatically the moment its quota arrives."""
    order = [p.strip() for p in os.environ.get("LLM_PROVIDERS", "bedrock,gemini").split(",") if p.strip()]
    out = []
    for name in order:
        if name == "bedrock":
            out.append(("bedrock", os.environ.get("MODEL_ID", "global.anthropic.claude-sonnet-4-6"), _bedrock_model))
        elif name == "gemini" and os.environ.get("GEMINI_API_KEY"):
            out.append(("gemini", os.environ.get("GEMINI_MODEL_ID", "gemini-3.5-flash-lite"), _gemini_model))
    return out


def run_agent(model, text: str) -> dict:
    """One Strands agent run: the model must call the typed `submit_triage` tool."""
    from strands import Agent, tool  # imported lazily: keeps cold starts fast for the other routes
    from strands.retry import ModelRetryStrategy

    captured: dict = {}

    @tool
    def submit_triage(
        people: int,
        vulnerable: list[str],
        adult_men: bool,
        urgency: str,
        needs: list[str],
        landmark: str,
        summary_en: str,
    ) -> str:
        """Record the structured triage for this night-patrol report.

        Args:
            people: number of people who need shelter
            vulnerable: subset of ["child", "elderly", "woman", "sick", "disabled"]
            adult_men: true if the group includes any adult man
            urgency: one of "critical", "high", "normal"
            needs: subset of ["blanket", "shelter_bed", "medical", "food"]
            landmark: the location described in the report, as written
            summary_en: one short English sentence for the coordinator
        """
        captured.update(
            people=people, vulnerable=vulnerable, adult_men=adult_men, urgency=urgency,
            needs=needs, landmark=landmark, summary_en=summary_en,
        )
        return "recorded"

    # Fail fast: at 1 AM a dispatch can't wait through long throttling backoffs; the next provider takes over.
    retry = ModelRetryStrategy(
        max_attempts=int(os.environ.get("AGENT_MAX_ATTEMPTS", "2")), initial_delay=1.0, max_delay=3.0
    )
    agent = Agent(
        model=model, tools=[submit_triage], system_prompt=SYSTEM_PROMPT,
        callback_handler=None, retry_strategy=retry,
    )
    agent(f"Night-patrol report:\n{text}")
    if not captured:
        raise RuntimeError("agent finished without calling submit_triage")
    return _clean(captured)


_SKIP_UNTIL: dict[str, float] = {}
QUOTA_SKIP_S = 15 * 60


def _is_quota_block(err: Exception) -> bool:
    text = f"{type(err).__name__} {err}".lower()
    return "too many tokens per day" in text or ("throttl" in text and "per day" in text)


def triage_with_agent(text: str) -> tuple[dict, str]:
    """Try each provider in order. Returns (triage, "provider:model").

    Circuit breaker: a provider that just failed with a daily-quota block is skipped for 15 minutes, so every
    report doesn't pay ~3 s to rediscover it. It is retried automatically afterwards, so Bedrock takes over by
    itself once its quota is provisioned."""
    import time

    errors = []
    for name, model_id, make in providers():
        if time.time() < _SKIP_UNTIL.get(name, 0):
            continue
        try:
            return run_agent(make(), text), f"{name}:{model_id}"
        except Exception as e:
            if _is_quota_block(e):
                _SKIP_UNTIL[name] = time.time() + QUOTA_SKIP_S
            msg = f"{name} failed: {type(e).__name__}: {str(e)[:200]}"
            print(f"[triage] {msg}")
            errors.append(msg)
    raise RuntimeError("; ".join(errors) or "no LLM provider available")


# ---------------- fallback ----------------
_WORDS = {
    # bachcha / bachche / bacha / baccha / bachhe / bachchi ...
    "child": r"\b(ba(?:ch|c)?c?hh?(?:[aei]|on|o)|child(ren)?|kids?|baby|infant|chhot[aei]|beti|beta|ladk[aei]\s+chhot[aei])\b",
    "elderly": r"\b(budh[aei]|buddh[aei]|buzurg|bujurg|old|elderly|dad[ai]|nan[ai]|aged)\b",
    "woman": r"\b(aurat|mahila|wom[ae]n|lady|ladies|female|didi|amma|maa)\b",
    "sick": r"\b(bimar|beemar|bukhar|fever|sick|ill|injured|chot|khoon|khansi|cough|behosh|unconscious|kaanp|shiver\w*)\b",
    "disabled": r"\b(disabled|wheelchair|viklang|langda|apahij|crutch\w*)\b",
}
_MALE = r"\b(uncle|aadmi|admi|man|men|bhai|bhaiya|dada|nana|chacha|budhe|buddhe|buzurg\s+aadmi|ladka|mard|sahab|baba)\b"
_NO_BLANKET = r"(kambal\s*(nahi|nahin|nhi)|no\s+blankets?|without\s+(a\s+)?blankets?|bina\s+kambal)"
_CRITICAL = r"\b(behosh|unconscious|kaanp|shiver\w*|injured|khoon|bleeding|bukhar|fever|thand\s*se\s*(akad|mar))\b"
_NUMBERS = {"ek": 1, "one": 1, "do": 2, "two": 2, "teen": 3, "three": 3, "char": 4, "chaar": 4, "four": 4,
            "paanch": 5, "panch": 5, "five": 5, "chhe": 6, "six": 6}


_PERSON = (r"(ba(?:ch|c)?c?hh?(?:[aei]|on|o)|aadmi|admi|aurat\w*|mahila\w*|log|logo|uncle|aunty|amma|budh\w*|"
           r"buzurg\w*|ladk\w*|child\w*|kids?|m[ae]n|wom[ae]n|people|persons?|baba|dada|dadi|nana|nani|bhai\w*|didi)")


def _count_people(t: str) -> int:
    """'ek aurat apne do bacchon ke saath' -> 1 + 2 = 3. Only numbers followed by a person word count."""
    total = 0
    for num, _ in re.findall(r"\b(\d{1,2}|" + "|".join(_NUMBERS) + r"|a)\s+(?:\w+\s+)?" + _PERSON + r"\b", t):
        total += int(num) if num.isdigit() else _NUMBERS.get(num, 1)
    return max(1, min(20, total))


def _plain_summary(people: int, vulnerable: list[str], adult_men: bool, landmark: str, needs: list[str]) -> str:
    """Readable English for the coordinator, e.g. 'An elderly woman is sleeping out in the cold, no blanket.'"""
    v = set(vulnerable)
    if people == 1:
        if "child" in v:
            who = "A child"
        elif "woman" in v:
            who = "An elderly woman" if "elderly" in v else "A woman"
        else:
            who = "An elderly man" if "elderly" in v else "A man" if adult_men else "One person"
        verb = "is"
    elif not ({"woman", "child"} & v):
        who = f"{people} people" + (", including elderly" if "elderly" in v else "")
        verb = "are"
    else:
        parts = []
        if "woman" in v:
            parts.append("a woman")
        if adult_men:
            parts.append("an elderly man" if "elderly" in v else "a man")
        if "child" in v:
            parts.append("children" if people - len(parts) > 1 else "a child")
        who = (" and ".join([", ".join(parts[:-1]), parts[-1]]) if len(parts) > 1 else parts[0]).capitalize() \
            if parts else f"{people} people"
        verb = "are"
    where = f" near {landmark}" if landmark else ""
    extra = []
    if "blanket" in needs:
        extra.append("no blanket")
    if "sick" in v:
        extra.append("may be unwell")
    tail = f", {' and '.join(extra)}" if extra else ""
    return f"{who} {verb} sleeping out in the cold{where}{tail}."


def triage_with_rules(text: str) -> dict:
    t = text.lower()
    vulnerable = [k for k, pat in _WORDS.items() if re.search(pat, t)]
    needs = ["shelter_bed"]
    if re.search(_NO_BLANKET, t) or "kambal" in t or "blanket" in t:
        needs.append("blanket")
    if "sick" in vulnerable:
        needs.append("medical")

    people = _count_people(t)

    if re.search(_CRITICAL, t) or "child" in vulnerable:
        urgency = "critical"
    elif {"elderly", "woman", "disabled"} & set(vulnerable) or "blanket" in needs:
        urgency = "high"
    else:
        urgency = "normal"

    landmark = ""
    m = re.search(r"([\w\s]{3,40}?)\s+(ke\s+(paas|neeche|niche|saamne|bahar)|near|under|outside)\b", t)
    if m:
        landmark = text[m.start(1):m.end(1)].strip()  # same span from the original text, original casing

    adult_men = bool(re.search(_MALE, t)) or not ({"woman", "child"} & set(vulnerable))
    return _clean({
        "adult_men": adult_men,
        "people": people, "vulnerable": vulnerable, "urgency": urgency, "needs": needs,
        "landmark": landmark, "summary_en": _plain_summary(people, vulnerable, adult_men, landmark, needs),
    })


_URGENCY_RANK = {"normal": 0, "high": 1, "critical": 2}


def apply_safety_guards(result: dict, text: str) -> dict:
    """Deterministic check on top of the LLM: where the model and the keyword rules disagree on safety, the more
    cautious answer wins. E.g. the model files "budhe uncle" under elderly but forgets he is an adult man, which
    would let him be sent to a women & children shelter."""
    rules = triage_with_rules(text)
    out = dict(result)
    out["adult_men"] = bool(result.get("adult_men")) or bool(re.search(_MALE, text.lower()))
    out["vulnerable"] = sorted(set(result.get("vulnerable") or []) | set(rules["vulnerable"]))
    if _URGENCY_RANK[rules["urgency"]] > _URGENCY_RANK.get(result.get("urgency"), 1):
        out["urgency"] = rules["urgency"]
    out["needs"] = sorted(set(result.get("needs") or []) | {n for n in rules["needs"] if n in ("blanket", "medical")})
    return out


_POOL = None


def triage(text: str) -> tuple[dict, str]:
    """Returns (triage, source). Source is shown in the UI so judges see when Bedrock did the work.

    The agent gets a hard time budget: if Bedrock is throttled, Strands retries with backoff, and the
    API Gateway limit is 29 s. After AGENT_TIMEOUT_S we stop waiting and use the rules instead.
    """
    global _POOL
    if os.environ.get("TRIAGE_MODE") != "rules":
        from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutTimeout

        if _POOL is None:
            _POOL = ThreadPoolExecutor(max_workers=4)
        future = _POOL.submit(triage_with_agent, text)
        try:
            result, source = future.result(timeout=float(os.environ.get("AGENT_TIMEOUT_S", "20")))
            return apply_safety_guards(result, text), source
        except FutTimeout:
            print("[triage] agent timed out, using rules fallback")
            # still log the real reason once the background call finishes (throttling, access, ...)
            future.add_done_callback(
                lambda f: f.exception() and print(f"[triage] late agent error: {type(f.exception()).__name__}: {f.exception()}")
            )
        except Exception as e:
            print(f"[triage] agent failed, using rules fallback: {type(e).__name__}: {e}")
    return triage_with_rules(text), "rules-fallback"
