#!/usr/bin/env bash
# The last-bed race, live. Resets demo data, then fires two reports for the SAME last bed at the SAME moment.
# Exactly one wins Moolchand's only bed; the other is re-routed on the spot.
# Usage: API=https://xxxx.execute-api.us-west-2.amazonaws.com DEMO_KEY=yourkey ./scripts/race_demo.sh
set -euo pipefail
: "${API:?set API to the ApiUrl output}"
: "${DEMO_KEY:?set DEMO_KEY}"

curl -s -X POST "$API/admin/reset" -H "x-demo-key: $DEMO_KEY" > /dev/null
echo "Demo data reset. Moolchand Family Shelter has exactly 1 free bed."
echo "Two volunteers report a child in the cold at the same moment..."

report() {
  curl -s -X POST "$API/reports" -H 'content-type: application/json' \
    -d "{\"text\":\"$1\",\"lat\":28.5645,\"lng\":77.2345,\"reporter\":\"$2\"}" > "/tmp/basera_$2.json"
}
report "Moolchand flyover ke neeche ek bachcha akela so raha hai, kambal nahi hai" "Devang" &
report "Flyover ke paas ek chhota bachcha thand mein kaanp raha hai" "Jeet" &
wait

for who in Devang Jeet; do
  python3 - "$who" <<'EOF'
import json, sys
who = sys.argv[1]
c = json.load(open(f"/tmp/basera_{who}.json"))
print(f"\n{who}: {c.get('status')} -> {c.get('shelterName')}")
for e in c.get("timeline", []):
    print("   -", e["msg"])
EOF
done
