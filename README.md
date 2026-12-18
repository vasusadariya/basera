# Basera — a bed for tonight

**It's 1 AM in a Delhi cold wave. A volunteer finds someone sleeping under a flyover.**
They type or speak one line, in Hinglish: *"Flyover ke neeche ek budhe uncle aur ek bachcha, kambal nahi hai."*
Basera's agent turns it into a case, **locks real beds** at the right nearby shelter, sends the nearest volunteer
carrying blankets, and keeps the case on track until the people are inside.

Built for **WeMakeDevs × AWS Builder Center — Winter Hacks** (Bharat Builds Tour, Dec 17–20, 2026).

> Demo data only. Shelter names and bed counts are illustrative and do not represent real shelters.

## Who it's for
Night-patrol volunteers of NGOs who run *Rain Basera* (night-shelter) rounds in North Indian cold waves, and the
coordinators and shelter desks they work with. Every winter people die of exposure on footpaths that are a few
kilometres from shelters with free beds. The bed exists; the coordination doesn't.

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
| "12 beds free", updated 5 hours ago | **Freshness-weighted ranking**: stale counts are penalised as if they were 6 km further away | Lambda |
| An uncle with a child, or a mother with kids | Groups are matched to shelters that accept them (no men in women-only shelters) | Strands agent + rules |
| Bedrock quota or outage at 1 AM | Provider chain: Amazon Bedrock first, then a second model through the same Strands agent, then keyword rules; 15 s total budget, so dispatch never stops | Strands Agents on Amazon Bedrock |

## Architecture
```mermaid
flowchart LR
  V[Volunteer phone<br/>report] -->|POST /reports| APIGW[API Gateway<br/>HTTP API]
  APIGW --> L[Lambda: api]
  L -->|triage| AG[Strands agent<br/>Amazon Bedrock]
  L -->|conditional writes| DB[(DynamoDB<br/>shelters · cases · volunteers)]
  L -->|one-time timer| SCH[EventBridge Scheduler]
  SCH -->|hold expired| R[Lambda: release-hold]
  R --> DB
  C[Coordinator map<br/>Amplify Hosting] -->|GET /state| APIGW
  S[Shelter desk] -->|POST /shelters/:id/beds| APIGW
```

- **Frontend:** Next.js (static export) on **AWS Amplify Hosting**. Coordinator map, volunteer report flow,
  volunteer "my case" view, shelter desk.
- **API:** **API Gateway HTTP API** → **AWS Lambda** (Python 3.12), deployed with **AWS SAM**.
- **Agent:** **Strands Agents** (AWS open source) on **Amazon Bedrock**. The agent must call a typed
  `submit_triage` tool (people, vulnerable groups, adult men present, urgency, needs, landmark, English summary).
- **State:** **Amazon DynamoDB** (on-demand). Every contested change is a conditional write.
- **Timers:** **Amazon EventBridge Scheduler** one-time schedules that delete themselves after firing.

## Run it
### Locally, no AWS account needed
```bash
pip install -r backend/tests/requirements.txt
python scripts/local_api.py                      # API on :8787 with an in-memory DynamoDB
cd frontend && npm ci && NEXT_PUBLIC_API_URL=http://localhost:8787 npm run dev
```

### Deploy to AWS
```bash
cd backend
sam build
sam deploy --parameter-overrides DemoKey=<your-secret>      # stack "basera", us-west-2
API=$(aws cloudformation describe-stacks --stack-name basera \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
curl -X POST "$API/admin/reset" -H "x-demo-key: <your-secret>"   # load demo data
```
Frontend: in the Amplify console, connect this repo (it detects `amplify.yml`, app root `frontend`) and set
the environment variable `NEXT_PUBLIC_API_URL` to `$API`.

Options: `ModelId` (default `global.anthropic.claude-sonnet-4-6`) and `HoldMinutes` (default 20) are stack
parameters.

**Second provider (optional).** Our own AWS account was created for this hackathon, and new accounts can
start with a Bedrock daily token quota of 0 until AWS Support provisions it. While that is pending, the same Strands
agent can also run on Gemini (`GeminiApiKey` parameter). Bedrock stays first in `LlmProviders`, so it takes over
automatically as soon as the quota arrives. The UI labels every case with the provider that triaged it.

**Cross-account Bedrock (optional).** Brand-new AWS accounts can start with a Bedrock daily token quota of 0.
If that happens, a team member's account with working quota can run `scripts/teammate_bedrock_role.sh` in
CloudShell. It creates an invoke-only IAM role trusted by Basera's account (with an external ID), and Basera calls
Bedrock through short-lived STS credentials:
`sam deploy --parameter-overrides DemoKey=... BedrockRoleArn=arn:aws:iam::<teammate>:role/basera-bedrock-invoker`.

### The last-bed race
```bash
API=$API DEMO_KEY=<your-secret> ./scripts/race_demo.sh
```

### Tests
```bash
cd backend && pytest -q    # 21 tests: concurrent last-bed race, multi-bed holds, expiry + re-route,
                           # stale-timer safety, freshness ranking, group matching, agent fallback
```

## API
| Method | Path | What it does |
|---|---|---|
| GET | `/state` | shelters, volunteers, latest cases, demo landmarks |
| POST | `/reports` | `{text, lat, lng, reporter}` → triage → hold beds → assign volunteer |
| POST | `/cases/{id}/accept` | volunteer confirms (HELD → CONFIRMED) |
| POST | `/cases/{id}/resolve` | checked in at the shelter (CONFIRMED → RESOLVED) |
| POST | `/shelters/{id}/beds` | shelter desk updates its free-bed count |
| POST | `/cases/{id}/expire` | demo: expire a hold now (same code path as the timer), needs `x-demo-key` |
| POST | `/admin/reset` | demo: reload demo data, needs `x-demo-key` |

## Privacy and dignity
No photos of people, no names of the people being helped, and only the location of the report. Reports are short
free text written by volunteers.

## Honest limitations
- Demo data for one city; no integration with real shelter systems yet.
- Authentication is out of scope for the hackathon build (the demo key only protects the reset endpoints).
- The rules fallback is far simpler than the agent; it exists so dispatch keeps working when Bedrock doesn't.

## AI coding tools used
- **Claude (Anthropic, claude.ai)**: architecture discussion, code generation for the backend, frontend and
  tests, and debugging. Every change was reviewed, run and committed by the team.
- *(Add any other tools you use, e.g. Codex or Claude Code.)*

## Credits
Next.js, React, Leaflet and react-leaflet (BSD/MIT), OpenStreetMap contributors and CARTO basemaps,
Strands Agents (Apache-2.0), google-genai (optional second provider), boto3, moto (tests).

## Team HackOps
Vasu Sadariya (lead) · Devang Vala · Jeet Tandel · Aryan Sawant
