"""Tests for Atlassian Forge Remote FIT auth, Jira requirement mapping, tenant isolation, and release confidence."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from backend.app.atlassian.auth import ForgeTokenVerifier
from backend.app.core.config import Settings
from backend.app.main import create_app


def _make_rsa_jwks() -> tuple[Any, dict[str, Any]]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(private_key.public_key()))
    public_jwk["kid"] = "faultline-test-kid-1"
    public_jwk["use"] = "sig"
    public_jwk["alg"] = "RS256"
    return private_key, {"keys": [public_jwk]}


def _sign_fit(
    private_key: Any,
    *,
    app_id: str = "ari:cloud:ecosystem::app/11111111-2222-3333-4444-555555555555",
    installation_id: str = "ari:cloud:ecosystem::installation/install-alpha",
    cloud_id: str = "cloud-alpha",
    issuer: str = "forge/invocation-token",
    exp_offset: int = 300,
) -> str:
    now = int(time.time())
    payload = {
        "iss": issuer,
        "aud": app_id,
        "iat": now,
        "nbf": now - 5,
        "exp": now + exp_offset,
        "context": {
            "cloudId": cloud_id,
            "siteUrl": "https://alpha-demo.atlassian.net",
        },
        "app": {
            "id": app_id,
            "installationId": installation_id,
        },
        "principal": {"accountId": "557058:judge-user"},
    }
    return jwt.encode(payload, private_key, algorithm="RS256", headers={"kid": "faultline-test-kid-1"})


def _isolated_client(tmp_path: Path, *, forge_auth_required: bool = False, forge_app_id: str = "") -> TestClient:
    settings = Settings(
        faultline_db_path=tmp_path / "faultline.db",
        faultline_artifacts_dir=tmp_path / "artifacts",
        sandbox_base_url="http://127.0.0.1:8001",
        forge_auth_required=forge_auth_required,
        forge_app_id=forge_app_id,
    )
    return TestClient(create_app(settings=settings))


async def _run_fit_test(tmp_path: Path) -> None:
    app_id = "ari:cloud:ecosystem::app/11111111-2222-3333-4444-555555555555"
    priv, jwks = _make_rsa_jwks()

    settings = Settings(
        faultline_db_path=tmp_path / "fit.db",
        faultline_artifacts_dir=tmp_path / "fit_artifacts",
        forge_auth_required=True,
        forge_app_id=app_id,
    )
    verifier = ForgeTokenVerifier(settings=settings)
    verifier._jwks_cache = jwks
    verifier._jwks_fetched_at = time.monotonic()

    valid_token = _sign_fit(priv, app_id=app_id, installation_id="install-A", cloud_id="cloud-A")
    ctx = await verifier.verify_token(valid_token)
    assert ctx.installation_id == "install-A"
    assert ctx.cloud_id == "cloud-A"
    assert ctx.principal_account_id == "557058:judge-user"

    # Wrong issuer must fail
    bad_iss = _sign_fit(priv, app_id=app_id, issuer="evil/issuer")
    try:
        await verifier.verify_token(bad_iss)
        raise AssertionError("Expected HTTPException for invalid issuer")
    except Exception as exc:
        assert "401" in str(getattr(exc, "status_code", exc))

    # Wrong audience must fail
    bad_aud = _sign_fit(priv, app_id="ari:cloud:ecosystem::app/other-app")
    try:
        await verifier.verify_token(bad_aud)
        raise AssertionError("Expected HTTPException for wrong audience")
    except Exception:
        pass


def test_fit_cryptographic_verification_and_fail_closed_auth(tmp_path: Path) -> None:
    import asyncio

    asyncio.run(_run_fit_test(tmp_path))

    app_id = "ari:cloud:ecosystem::app/11111111-2222-3333-4444-555555555555"
    client = _isolated_client(tmp_path, forge_auth_required=True, forge_app_id=app_id)
    r = client.get("/api/forge/health")
    assert r.status_code == 401
    r2 = client.post("/api/forge/map-issue", json={"issue_key": "PAY-1", "summary": "Test"})
    assert r2.status_code == 401


def test_requirement_to_invariant_mapping_extracts_provenance_and_handles_unsupported(
    tmp_path: Path,
) -> None:
    client = _isolated_client(tmp_path)

    # Ordering / checkout issue without structured AC field -> extracts from description
    r_order = client.post(
        "/api/forge/map-issue",
        json={
            "issue_key": "CHK-42",
            "summary": "Checkout confirmation fails cleanly without duplicate orders on retry",
            "description": (
                "Context: mobile checkout loses responses on tunnel drops.\n"
                "Acceptance Criteria:\n"
                "- Retrying a submitted checkout order after lost HTTP response must not create duplicate orders."
            ),
            "labels": ["checkout", "resilience"],
        },
    )
    assert r_order.status_code == 200
    body = r_order.json()
    assert body["supported"] is True
    assert body["recommended_workflow_id"] == "ordering_sandbox"
    assert body["proposed_invariant_id"] == "one_order_per_logical_operation"
    assert body["recommended_experiment"] == "post_commit_response_loss"
    assert body["extracted_requirements"][0]["source_field"] == "description"

    # Reservation issue with structured AC field -> maps to reservation_sandbox
    r_res = client.post(
        "/api/forge/map-issue",
        json={
            "issue_key": "RES-9",
            "summary": "GPU slot reservation retry safety",
            "acceptance_criteria": "A booking request must not reserve seats twice when the request is retried.",
            "labels": ["booking"],
        },
    )
    assert r_res.status_code == 200
    res_body = r_res.json()
    assert res_body["supported"] is True
    assert res_body["recommended_workflow_id"] == "reservation_sandbox"
    assert res_body["proposed_invariant_id"] == "one_reservation_no_double_capacity_drain"
    assert res_body["extracted_requirements"][0]["source_field"] == "acceptance_criteria"

    # Unrelated issue -> explicit "No supported investigation available."
    r_unsup = client.post(
        "/api/forge/map-issue",
        json={
            "issue_key": "UI-77",
            "summary": "Adjust sidebar footer font weight",
            "description": "Increase Tailwind font weight from 400 to 500 on desktop footer.",
        },
    )
    assert r_unsup.status_code == 200
    unsup_body = r_unsup.json()
    assert unsup_body["supported"] is False
    assert unsup_body["status_message"] == "No supported investigation available."


def test_forge_e2e_tenant_isolation_bug_preview_dedup_and_confidence(
    faultline_env: Any,
) -> None:
    """Verify full Jira issue -> Playwright execution -> verification -> tenant isolation -> bug dedup -> protected compare."""
    settings, _ = faultline_env
    client = TestClient(create_app(settings=settings))

    # Empty first-run workbench check for install-A
    wb_a = client.get("/api/forge/workbench", headers={"x-faultline-dev-installation": "install-A"})
    assert wb_a.status_code == 200
    assert wb_a.json()["investigations"] == []

    conf_init = client.get(
        "/api/forge/issues/PAY-101",
        headers={"x-faultline-dev-installation": "install-A"},
    )
    assert conf_init.json()["release_confidence"]["status"] == "NOT TESTED"

    # Launch vulnerable run synchronously via ?wait=true as install-A
    start_res = client.post(
        "/api/forge/investigations?wait=true",
        headers={"x-faultline-dev-installation": "install-A"},
        json={
            "issue": {
                "issue_key": "PAY-101",
                "project_key": "PAY",
                "summary": "Checkout order retry must be idempotent on lost response",
                "acceptance_criteria": "Retrying after a lost HTTP response must commit at most one order.",
            },
            "workflow_id": "ordering_sandbox",
            "sandbox_mode": "vulnerable",
            "experiment": "post_commit_response_loss",
            "source_requirement": "Retrying after a lost HTTP response must commit at most one order.",
            "source_field": "acceptance_criteria",
            "proposed_invariant_id": "one_order_per_logical_operation",
        },
    )
    assert start_res.status_code == 201
    detail = start_res.json()
    inv_id = detail["investigation"]["investigation_id"]
    assert detail["run"]["verification"]["status"] == "failed"
    assert detail["run"]["verification"]["actual_count"] == 2
    assert detail["release_confidence"]["status"] == "INVARIANT VIOLATED"

    # Tenant isolation: install-B MUST NOT see install-A's investigation or workbench rows
    iso_get = client.get(
        f"/api/forge/investigations/{inv_id}",
        headers={"x-faultline-dev-installation": "install-B"},
    )
    assert iso_get.status_code == 404
    wb_b = client.get("/api/forge/workbench", headers={"x-faultline-dev-installation": "install-B"})
    assert wb_b.json()["investigations"] == []

    # Preview bug -> record created -> duplicate guard triggers on second preview
    prev1 = client.post(
        "/api/forge/bugs/preview",
        headers={"x-faultline-dev-installation": "install-A"},
        json={"investigation_id": inv_id},
    )
    assert prev1.status_code == 200
    assert prev1.json()["eligible"] is True
    assert prev1.json()["duplicate_detected"] is False
    assert "PAY-101" in prev1.json()["summary"]

    rec = client.post(
        "/api/forge/bugs/record",
        headers={"x-faultline-dev-installation": "install-A"},
        json={
            "investigation_id": inv_id,
            "bug_issue_key": "PAY-102",
            "project_key": "PAY",
            "invariant_id": "one_order_per_logical_operation",
        },
    )
    assert rec.status_code == 200
    assert rec.json()["bug_issue_key"] == "PAY-102"

    prev2 = client.post(
        "/api/forge/bugs/preview",
        headers={"x-faultline-dev-installation": "install-A"},
        json={"investigation_id": inv_id},
    )
    assert prev2.json()["duplicate_detected"] is True
    assert prev2.json()["existing_bug"]["bug_issue_key"] == "PAY-102"

    # Compare protected execution -> verifies protected remediation under same workflow & fault
    prot = client.post(
        f"/api/forge/investigations/{inv_id}/compare-protected",
        headers={"x-faultline-dev-installation": "install-A"},
    )
    assert prot.status_code == 200
    prot_detail = prot.json()
    assert prot_detail["run"]["verification"]["status"] == "passed"
    assert prot_detail["run"]["verification"]["actual_count"] == 1
    assert prot_detail["release_confidence"]["status"] == "VERIFIED FOR TESTED CONDITIONS"
    assert len(prot_detail["release_confidence"]["evaluated_conditions"]) == 2
