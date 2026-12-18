"""Official Forge Invocation Token (FIT) JWKS verification and installation context binding."""

from __future__ import annotations

import json
import time
from typing import Any

import httpx
import jwt
from fastapi import HTTPException, Request, status
from pydantic import BaseModel

from backend.app.core.config import Settings


class ForgeContext(BaseModel):
    """Trusted installation & user identity derived strictly from verified FIT claims (or local dev mode)."""

    installation_id: str
    cloud_id: str
    site_url: str | None = None
    principal_account_id: str | None = None
    app_id: str | None = None
    auth_mode: str = "forge_invocation_token"


class ForgeTokenVerifier:
    """Verifies Atlassian Forge Invocation Tokens (FIT) using cached remote JWKS keys."""

    EXPECTED_ISSUER = "forge/invocation-token"

    def __init__(self, settings: Settings, cache_ttl_seconds: float = 300.0) -> None:
        self.settings = settings
        self.cache_ttl_seconds = cache_ttl_seconds
        self._jwks_cache: dict[str, Any] | None = None
        self._jwks_fetched_at: float = 0.0

    async def _get_jwks(self, *, force_refresh: bool = False) -> dict[str, Any]:
        now = time.monotonic()
        if (
            not force_refresh
            and self._jwks_cache is not None
            and (now - self._jwks_fetched_at) < self.cache_ttl_seconds
        ):
            return self._jwks_cache

        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(self.settings.forge_jwks_url)
            resp.raise_for_status()
            data = resp.json()
        if not isinstance(data, dict) or not isinstance(data.get("keys"), list):
            raise ValueError("Invalid JWKS payload from Atlassian JWKS endpoint.")
        self._jwks_cache = data
        self._jwks_fetched_at = now
        return data

    async def _resolve_signing_key(self, token: str) -> Any:
        header = jwt.get_unverified_header(token)
        kid = header.get("kid")
        alg = header.get("alg")
        if alg != "RS256":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Unsupported Forge token algorithm: {alg}",
            )

        for force_refresh in (False, True):
            jwks = await self._get_jwks(force_refresh=force_refresh)
            for jwk_dict in jwks.get("keys", []):
                if kid is None or jwk_dict.get("kid") == kid:
                    return jwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(jwk_dict))

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unable to match Forge Invocation Token key ID in Atlassian JWKS.",
        )

    async def verify_token(self, token: str) -> ForgeContext:
        """Cryptographically verify a Forge Invocation Token and extract trusted installation context."""
        expected_app_id = self.settings.forge_app_id.strip()
        if not expected_app_id:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="FORGE_APP_ID must be configured on the remote backend before verifying FIT tokens.",
            )

        try:
            key = await self._resolve_signing_key(token)
            claims = jwt.decode(
                token,
                key=key,
                algorithms=["RS256"],
                audience=expected_app_id,
                issuer=self.EXPECTED_ISSUER,
                options={"require": ["exp", "iss", "aud"]},
            )
        except HTTPException:
            raise
        except jwt.PyJWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Invalid Forge Invocation Token: {exc}",
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Forge JWKS verification failure: {exc}",
            ) from exc

        app_claim = claims.get("app") if isinstance(claims.get("app"), dict) else {}
        token_app_id = app_claim.get("id")
        if token_app_id and token_app_id != expected_app_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="FIT app.id claim does not match trusted FORGE_APP_ID.",
            )

        ctx_claim = claims.get("context") if isinstance(claims.get("context"), dict) else {}
        inst_claim = (
            app_claim.get("installation")
            if isinstance(app_claim.get("installation"), dict)
            else {}
        )
        cloud_id = (
            str(
                ctx_claim.get("cloudId")
                or claims.get("cloudId")
                or inst_claim.get("id")
                or ""
            ).strip()
        )
        installation_id = (
            str(
                app_claim.get("installationId")
                or inst_claim.get("id")
                or cloud_id
                or ""
            ).strip()
        )
        if not installation_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="FIT payload missing trusted installation/cloud identity.",
            )

        principal = claims.get("principal")
        if isinstance(principal, dict):
            principal = principal.get("accountId")

        return ForgeContext(
            installation_id=installation_id,
            cloud_id=cloud_id or installation_id,
            site_url=(ctx_claim.get("siteUrl") or claims.get("siteUrl")),
            principal_account_id=str(principal) if principal else None,
            app_id=str(token_app_id or expected_app_id),
            auth_mode="forge_invocation_token",
        )

    async def authenticate_request(self, request: Request) -> ForgeContext:
        """Authenticate an incoming /api/forge request; fail closed when FORGE_AUTH_REQUIRED is true."""
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("bearer "):
            token = auth_header.split(" ", 1)[1].strip()
            if not token:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Empty Bearer token.",
                )
            return await self.verify_token(token)

        if self.settings.forge_auth_required:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Forge Invocation Token (Authorization: Bearer <FIT>) is required.",
            )

        # Explicit unauthenticated local dev mode only (never reachable when FORGE_AUTH_REQUIRED=true).
        dev_install = (request.headers.get("x-faultline-dev-installation") or "local-dev").strip()
        return ForgeContext(
            installation_id=dev_install or "local-dev",
            cloud_id=dev_install or "local-dev",
            site_url="http://127.0.0.1",
            principal_account_id="local-developer",
            app_id=self.settings.forge_app_id or "local-dev-app",
            auth_mode="local_dev_bypass",
        )
