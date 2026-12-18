#!/usr/bin/env bash
# Run this in AWS CloudShell (us-west-2) of the TEAMMATE's AWS account — the one whose Bedrock quota works.
# 1) checks which Bedrock models answer in that account
# 2) creates role "basera-bedrock-invoker" that ONLY lets Basera's account (209016566161) invoke Bedrock models,
#    protected by an external ID. No access keys are created or shared.
# Safe to re-run.
set -uo pipefail
export AWS_REGION=us-west-2
BASERA_ACCOUNT=209016566161
EXTERNAL_ID=basera-hackops
ROLE=basera-bedrock-invoker

echo "== 1. Which models answer in this account?"
for M in global.anthropic.claude-sonnet-4-6 global.anthropic.claude-haiku-4-5-20251001-v1:0 global.amazon.nova-2-lite-v1:0; do
  if OUT=$(aws bedrock-runtime converse --model-id "$M" \
      --messages '[{"role":"user","content":[{"text":"say ok"}]}]' --inference-config '{"maxTokens":10}' \
      --query 'output.message.content[0].text' --output text 2>&1); then
    echo "OK   $M"
  else
    echo "FAIL $M -> $(echo "$OUT" | tail -1)"
  fi
done
echo "(If Claude says 'use case details have not been submitted': open Bedrock > Model catalog > Claude Sonnet 4.6,"
echo " submit the use-case form, wait ~5 min and re-run. If EVERYTHING says 'Too many tokens per day', this"
echo " account has the same new-account block — stop here and tell Vasu.)"

echo; echo "== 2. Creating role $ROLE"
cat > /tmp/basera-trust.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "AWS": "arn:aws:iam::${BASERA_ACCOUNT}:root" },
    "Action": "sts:AssumeRole",
    "Condition": { "StringEquals": { "sts:ExternalId": "${EXTERNAL_ID}" } }
  }]
}
EOF
cat > /tmp/basera-perm.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
      "Resource": ["arn:aws:bedrock:*:*:inference-profile/*", "arn:aws:bedrock:*::foundation-model/*"]
    },
    {
      "Effect": "Allow",
      "Action": ["aws-marketplace:ViewSubscriptions", "aws-marketplace:Subscribe"],
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:CalledViaLast": "bedrock.amazonaws.com" } }
    }
  ]
}
EOF
if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws iam update-assume-role-policy --role-name "$ROLE" --policy-document file:///tmp/basera-trust.json
else
  aws iam create-role --role-name "$ROLE" --assume-role-policy-document file:///tmp/basera-trust.json \
    --description "Lets the Basera hackathon app invoke Bedrock models (invoke only)" >/dev/null
fi
aws iam put-role-policy --role-name "$ROLE" --policy-name invoke-bedrock-only --policy-document file:///tmp/basera-perm.json

echo; echo "== 3. Send this line to Vasu:"
echo "BEDROCK_ROLE_ARN=$(aws iam get-role --role-name "$ROLE" --query Role.Arn --output text)"
echo "(To remove it after the hackathon: aws iam delete-role-policy --role-name $ROLE --policy-name invoke-bedrock-only && aws iam delete-role --role-name $ROLE)"
