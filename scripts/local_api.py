"""Run the Basera API locally against an in-memory mock of DynamoDB (moto). No AWS account needed.

    pip install -r backend/tests/requirements.txt
    python scripts/local_api.py            # http://localhost:8787  (rules triage)
    TRIAGE_MODE=agent AWS_PROFILE=winterhacks python scripts/local_api.py   # real Bedrock triage, mock tables

Then: cd frontend && NEXT_PUBLIC_API_URL=http://localhost:8787 npm run dev
"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend", "src"))

os.environ.setdefault("AWS_DEFAULT_REGION", "us-west-2")
os.environ.setdefault("AWS_REGION", "us-west-2")
os.environ.update(SHELTERS_TABLE="shelters", CASES_TABLE="cases", VOLUNTEERS_TABLE="volunteers",
                  DISABLE_SCHEDULER="1")
os.environ.setdefault("DEMO_KEY", "local")
os.environ.setdefault("TRIAGE_MODE", "rules")

from moto import mock_aws  # noqa: E402

mock = mock_aws(config={"core": {"service_whitelist": ["dynamodb"]}}) if os.environ.get("TRIAGE_MODE") == "agent" else mock_aws()
mock.start()

import boto3  # noqa: E402

import app  # noqa: E402

ddb = boto3.resource("dynamodb", region_name="us-west-2")
for name in ("shelters", "cases", "volunteers"):
    ddb.create_table(TableName=name, BillingMode="PAY_PER_REQUEST",
                     AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}],
                     KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}])
app.api_handler({"requestContext": {"http": {"method": "POST"}}, "rawPath": "/admin/reset",
                 "headers": {"x-demo-key": os.environ["DEMO_KEY"]}})

CORS = {"access-control-allow-origin": "*", "access-control-allow-headers": "content-type,x-demo-key",
        "access-control-allow-methods": "GET,POST,OPTIONS"}


class Handler(BaseHTTPRequestHandler):
    def _go(self, method):
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length).decode() if length else None
        r = app.api_handler({"requestContext": {"http": {"method": method}}, "rawPath": self.path.split("?")[0],
                             "body": body, "headers": dict(self.headers)})
        self.send_response(r["statusCode"])
        for k, v in {**r.get("headers", {}), **CORS}.items():
            self.send_header(k, v)
        self.end_headers()
        if r["statusCode"] != 204:
            self.wfile.write(r["body"].encode())

    def do_GET(self):
        self._go("GET")

    def do_POST(self):
        self._go("POST")

    def do_OPTIONS(self):
        self._go("OPTIONS")

    def log_message(self, fmt, *args):
        sys.stderr.write("[api] " + fmt % args + "\n")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8787"))
    print(f"Basera local API on http://localhost:{port}  (demo key: {os.environ['DEMO_KEY']}, triage: {os.environ['TRIAGE_MODE']})")
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
