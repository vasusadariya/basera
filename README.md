# Basera — a bed for tonight

**It's 1 AM in a Delhi cold wave. A volunteer finds someone sleeping under a flyover.**
They type one line, in Hinglish: *"Flyover ke neeche ek budhe uncle aur ek bachcha, kambal nahi hai."*
Basera's agent turns it into a case, **locks real beds** at the right nearby shelter, sends the nearest volunteer
carrying blankets, and keeps the case on track until the people are inside.

**Live app:** https://basera-rakhl2.amplify.app · **Demo video:** https://youtu.be/552Sc9WH4uc ·
Built for **WeMakeDevs × AWS Builder Center — Winter Hacks** (Bharat Builds Tour, Dec 17–20, 2026).

> Demo data only. Shelter names and bed counts are illustrative and do not represent real shelters.

![Coordinator view on the live site: Amazon Location map, open cases, beds held and volunteers](docs/screens/coordinator.jpg)

## Who it's for, and why this season
Night-patrol volunteers of NGOs who run *Rain Basera* (night-shelter) rounds in North Indian cold waves, and the
coordinators and shelter desks they work with. Every winter people die of exposure on footpaths a few kilometres
from shelters with free beds. **The bed exists; the coordination doesn't.** At 1 AM a volunteer has a phone, a
blanket and no idea which shelter still has room, or whether a family can stay together there.

## How it works
| Volunteer reports | Basera answers in seconds | The volunteer on patrol |
|---|---|---|
| ![Report screen](docs/screens/report.jpg) | ![Result: bed locked, volunteer assigned, every decision explained](docs/screens/result.jpg) | ![Volunteer view with directions and one-tap confirm](docs/screens/volunteer.jpg) |

1. **Report:** one line in Hindi, Hinglish or English, plus GPS or a landmark.
2. **Triage:** a Strands agent must call a typed `submit_triage` tool: how many people, who is vulnerable
   (child, elderly, woman, sick, disabled), whether an adult man is in the group, urgency, needs, landmark and a
   one-line English summary for the coordinator.
3. **Match:** shelters are ranked by distance, **freshness of their bed count**, and whether they accept this
   group. Nearer shelters that were skipped are listed with the reason ("full", "doesn't take children").
4. **Lock:** the beds (one per person) are held atomically; the nearest free volunteer, preferably one carrying
   blankets, is assigned.
5. **Confirm or re-route:** the volunteer taps "I'm on it". If nobody confirms in 20 minutes, the hold expires on
   its own, the beds are released and the case is re-routed to the next shelter.
6. **Check in:** "Checked in at the shelter" closes the case and frees the volunteer.

## The hard part: the last-bed problem
Shelter bed counts are updated by hand and go stale. At 1 AM two volunteers can send two families to the same
last bed, and someone walks 3 km in the cold to be turned away. Basera treats a bed like a ticket that can't be
oversold:

| Problem | Basera's answer | AWS piece |
|---|---|---|
| Two volunteers race for the last bed | **Atomic hold**: `bedsFree >= n` conditional write; exactly one wins, the other is re-routed instantly | DynamoDB conditional writes |
| A family of 3 needs 3 beds in one place | Holds lock `n` beds at once, or none | DynamoDB |
| Nobody confirms and the bed sits idle | Each hold **expires** (20 min); the beds are released and the case is re-routed automatically | EventBridge Scheduler → Lambda |
| A late timer fires after the volunteer confirmed | State transitions are conditional (`HELD → CONFIRMED` / `HELD → REROUTING`, same hold attempt), so stale timers do nothing | DynamoDB |
| "12 beds free", updated 5 hours ago | **Freshness-weighted ranking**: a fully stale count is penalised as if it were 6 km further away | Lambda |
| An uncle with a child, or a mother with kids | Groups go only to shelters that accept all of them (no men in a women & children shelter) | Strands agent + safety guards |
| The LLM gets a safety fact wrong | **Deterministic guards** over the model's output: on safety (adult man present, vulnerable groups, urgency, blanket/medical needs) the more cautious of model and rules wins | Lambda |
| LLM quota or outage at 1 AM | Provider chain: **Amazon Bedrock first**, then a second model through the same Strands agent, then keyword rules; 20 s total budget, so dispatch never stops | Strands Agents |

Try the race yourself on the live site: **Tonight → Demo controls → "Run the last-bed race"** (the demo key is shared in our submission). Two children are
reported at the same moment next to a shelter with one bed; exactly one gets it and the other is routed on.

## Architecture
![Architecture: Amplify, API Gateway, Lambda, Strands Agents, Amazon Bedrock, DynamoDB, EventBridge Scheduler, Amazon Location Service](docs/architecture.png)

| AWS service | What it does in Basera | Why this one |
|---|---|---|
| **AWS Amplify Hosting** | Hosts the Next.js app; rebuilds from GitHub on every push | Zero-ops hosting with CI built in |
| **Amazon API Gateway** (HTTP API) | Public API for reports, state, confirmations, shelter updates | Cheap, simple, CORS built in |
| **AWS Lambda** (Python 3.12) | Triage, ranking, atomic holds, assignment; a second function releases expired holds | Pay per request; nothing idles overnight |
| **Strands Agents** (AWS open source) | The triage agent and its typed `submit_triage` tool | Model-agnostic agent loop with tool calling |
| **Amazon Bedrock** | First-choice model for the agent (Claude Sonnet 4.6) | Managed models with no keys to manage |
| **Amazon DynamoDB** (on-demand) | Shelters, cases, volunteers; every contested change is a conditional write | Atomic conditional updates are exactly the "can't oversell a bed" primitive |
| **Amazon EventBridge Scheduler** | One-time timer per hold that deletes itself after firing | Precise per-case timers without a polling job |
| **Amazon Location Service** | Dark Delhi street map (Maps v2) | API key restricted to map tiles and to our own site |
| **AWS SAM / CloudFormation** | Everything above (except Amplify) is one stack in `backend/template.yaml` | Reproducible deploy in two commands |

### A note on Bedrock and the second model
Our AWS account was created for this hackathon. New accounts can start with every Bedrock daily token quota at
**0** until AWS Support provisions it, so every model call returned *"Too many tokens per day"* on the first try.
We opened a support case and built around it instead of waiting: the same Strands agent falls back to Google
Gemini while Bedrock is blocked, and **Bedrock stays first in the chain**. After a quota error, Bedrock is skipped
for 15 minutes and then tried again automatically, so it takes over by itself once the quota arrives. Every case in
the UI says which provider triaged it. (`scripts/teammate_bedrock_role.sh` adds a cross-account option: Basera can
call Bedrock in another account through an invoke-only IAM role and short-lived STS credentials.)

## Run it
### Locally, no AWS account needed
```bash
pip install -r backend/tests/requirements.txt
python scripts/local_api.py   # API on :8787 with an in-memory DynamoDB (moto)
cd frontend && npm ci && NEXT_PUBLIC_API_URL=http://localhost:8787 npm run dev
```

### Deploy to AWS
```bash
cd backend
sam build
sam deploy --parameter-overrides DemoKey=<your-secret> GeminiApiKey=<optional>   # stack "basera", us-west-2
API=$(aws cloudformation describe-stacks --stack-name basera \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
curl -X POST "$API/admin/reset" -H "x-demo-key: <your-secret>"   # load demo data
```
Frontend: in the Amplify console, connect this repo with app root `frontend` (it uses `amplify.yml`). The app
defaults to our deployed API; set `NEXT_PUBLIC_API_URL` to point it elsewhere.

Stack parameters: `ModelId` (default `global.anthropic.claude-sonnet-4-6`), `HoldMinutes` (20), `LlmProviders`
(`bedrock,gemini`), `GeminiApiKey`, `GeminiModelId`, `BedrockRoleArn`, `MapAllowedReferers`.

### The last-bed race from a terminal
```bash
API=$API DEMO_KEY=<your-secret> ./scripts/race_demo.sh
```

### Tests
```bash
cd backend && pytest -q
```
29 tests (moto, no AWS needed): six concurrent reports racing for one bed, multi-bed holds, hold expiry and
re-route, stale-timer safety, freshness ranking, group matching and skip explanations, LLM safety guards, the
provider chain, the quota circuit breaker, and the rules fallback for Hinglish.

## API
| Method | Path | What it does |
|---|---|---|
| GET | `/state` | Shelters, volunteers, latest cases, demo landmarks, map style |
| POST | `/reports` | `{text, lat, lng, reporter}` → triage → hold beds → assign volunteer |
| POST | `/cases/{id}/accept` | Volunteer confirms (HELD → CONFIRMED) |
| POST | `/cases/{id}/resolve` | Checked in at the shelter (CONFIRMED → RESOLVED) |
| POST | `/shelters/{id}/beds` | Shelter desk updates its free-bed count |
| POST | `/cases/{id}/expire` | Demo: expire a hold now (same code path as the timer); needs `x-demo-key` |
| POST | `/admin/reset` | Demo: reload demo data; needs `x-demo-key` |

## Privacy and dignity
No photos of people, no names of the people being helped, and only the location of the report. Reports are short
free text written by volunteers.

## Honest limitations
- Demo data for one city; no integration with real shelter systems yet.
- Authentication is out of scope for the hackathon build (the demo key only protects the demo endpoints).
- While our new account's Bedrock quota is pending, live triage runs on the second model; the keyword rules are a
  last resort and much simpler than the agent.
- Voice notes (Amazon Transcribe) are not built yet; reports are typed.

## AI coding tools used
- **Claude (Anthropic, claude.ai):** architecture discussion, code generation for the backend, frontend and tests,
  the architecture diagram, and debugging. Every change was reviewed, run, deployed and committed by the team.

## Credits
Next.js and React (MIT), MapLibre GL JS (BSD-3-Clause), Amazon Location Service maps (© AWS, HERE),
OpenStreetMap contributors (fallback map), Strands Agents (Apache-2.0), google-genai (Apache-2.0), boto3
(Apache-2.0), moto (Apache-2.0, tests).

## Team HackOps
Vasu Sadariya (lead) · Devang Vala · Jeet Tandel · Aryan Sawant
