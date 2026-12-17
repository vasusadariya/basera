"""DynamoDB access for Basera. Every state change that two people could race on is a conditional write."""
import os
from decimal import Decimal

import boto3
from botocore.exceptions import ClientError

_ddb = None


def _resource():
    global _ddb
    if _ddb is None:
        _ddb = boto3.resource("dynamodb")
    return _ddb


def table(kind: str):
    """kind: 'shelters' | 'cases' | 'volunteers'"""
    return _resource().Table(os.environ[f"{kind.upper()}_TABLE"])


# ---------- type conversion (DynamoDB wants Decimal, JSON wants float) ----------
def to_ddb(obj):
    if isinstance(obj, float):
        return Decimal(str(obj))
    if isinstance(obj, dict):
        return {k: to_ddb(v) for k, v in obj.items() if v is not None}
    if isinstance(obj, list):
        return [to_ddb(v) for v in obj]
    return obj


def from_ddb(obj):
    if isinstance(obj, Decimal):
        return int(obj) if obj == obj.to_integral_value() else float(obj)
    if isinstance(obj, dict):
        return {k: from_ddb(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [from_ddb(v) for v in obj]
    return obj


def _is_conditional_failure(err: ClientError) -> bool:
    return err.response["Error"]["Code"] == "ConditionalCheckFailedException"


# ---------- generic ----------
def scan_all(kind: str) -> list[dict]:
    t = table(kind)
    items, kwargs = [], {}
    while True:
        page = t.scan(**kwargs)
        items.extend(page.get("Items", []))
        if "LastEvaluatedKey" not in page:
            return [from_ddb(i) for i in items]
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def get(kind: str, item_id: str) -> dict | None:
    item = table(kind).get_item(Key={"id": item_id}).get("Item")
    return from_ddb(item) if item else None


def put(kind: str, item: dict) -> None:
    table(kind).put_item(Item=to_ddb(item))


def wipe(kind: str) -> None:
    t = table(kind)
    with t.batch_writer() as batch:
        for item in scan_all(kind):
            batch.delete_item(Key={"id": item["id"]})


# ---------- the hard part: atomic bed holds ----------
def hold_bed(shelter_id: str, beds: int = 1) -> bool:
    """Take `beds` beds only if that many are still free. Two volunteers racing for the last bed: exactly one wins."""
    try:
        table("shelters").update_item(
            Key={"id": shelter_id},
            UpdateExpression="SET bedsFree = bedsFree - :n",
            ConditionExpression="bedsFree >= :n",
            ExpressionAttributeValues={":n": beds},
        )
        return True
    except ClientError as e:
        if _is_conditional_failure(e):
            return False
        raise


def release_bed(shelter_id: str, beds: int = 1) -> None:
    """Give beds back, never above capacity (conditions can't do arithmetic, so precompute the limit)."""
    shelter = get("shelters", shelter_id)
    if not shelter:
        return
    try:
        table("shelters").update_item(
            Key={"id": shelter_id},
            UpdateExpression="SET bedsFree = bedsFree + :n",
            ConditionExpression="bedsFree <= :max_before",
            ExpressionAttributeValues={":n": beds, ":max_before": int(shelter["bedsTotal"]) - beds},
        )
    except ClientError as e:
        if not _is_conditional_failure(e):
            raise


def set_beds(shelter_id: str, beds_free: int, now: int) -> dict | None:
    try:
        res = table("shelters").update_item(
            Key={"id": shelter_id},
            UpdateExpression="SET bedsFree = :b, updatedAt = :t",
            ConditionExpression="attribute_exists(id) AND :b <= bedsTotal",
            ExpressionAttributeValues={":b": beds_free, ":t": now},
            ReturnValues="ALL_NEW",
        )
        return from_ddb(res["Attributes"])
    except ClientError as e:
        if _is_conditional_failure(e):
            return None
        raise


# ---------- volunteers ----------
def claim_volunteer(volunteer_id: str, case_id: str) -> bool:
    try:
        table("volunteers").update_item(
            Key={"id": volunteer_id},
            UpdateExpression="SET #s = :busy, caseId = :c",
            ConditionExpression="#s = :avail",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":busy": "BUSY", ":avail": "AVAILABLE", ":c": case_id},
        )
        return True
    except ClientError as e:
        if _is_conditional_failure(e):
            return False
        raise


def free_volunteer(volunteer_id: str) -> None:
    table("volunteers").update_item(
        Key={"id": volunteer_id},
        UpdateExpression="SET #s = :avail REMOVE caseId",
        ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={":avail": "AVAILABLE"},
    )


# ---------- case state machine ----------
def transition_case(case_id: str, from_status: str, to_status: str, extra_condition_attempt: int | None = None) -> bool:
    """Move a case between states only if it is still in `from_status` (and, optionally, on the same hold attempt)."""
    cond = "#s = :from"
    values = {":from": from_status, ":to": to_status}
    if extra_condition_attempt is not None:
        cond += " AND attempt = :a"
        values[":a"] = extra_condition_attempt
    try:
        table("cases").update_item(
            Key={"id": case_id},
            UpdateExpression="SET #s = :to",
            ConditionExpression=cond,
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues=values,
        )
        return True
    except ClientError as e:
        if _is_conditional_failure(e):
            return False
        raise
