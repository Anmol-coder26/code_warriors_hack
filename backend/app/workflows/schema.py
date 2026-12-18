"""Pydantic-validated declarative workflow schema with strict loopback and action allowlists."""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from backend.app.core.config import is_loopback_url
from backend.app.models.domain import ExperimentName, SandboxMode

BrowserStepAction = Literal[
    "navigate",
    "fill",
    "select",
    "click",
    "wait_visible",
    "read_text",
    "screenshot",
]


class BrowserStep(BaseModel):
    """Constrained, declarative browser interaction step (no JS/shell/SQL allowed)."""

    action: BrowserStepAction
    selector: str | None = Field(default=None, max_length=200)
    input_key: str | None = Field(default=None, max_length=64)
    value: str | None = Field(default=None, max_length=240)
    label: str | None = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def validate_step_fields(self) -> "BrowserStep":
        if self.action in {"fill", "select", "click", "wait_visible", "read_text"} and not self.selector:
            raise ValueError(f"BrowserStep action '{self.action}' requires a non-empty selector")
        if self.selector and ("javascript:" in self.selector.lower() or "<script" in self.selector.lower()):
            raise ValueError("Unsafe selector rejected")
        return self


class MutationRequestSpec(BaseModel):
    """Identifies the primary state-mutating HTTP request targeted by fault injection."""

    method: Literal["POST", "PUT", "PATCH"] = "POST"
    url_pattern_template: str = Field(..., min_length=3, max_length=200)

    @field_validator("url_pattern_template")
    @classmethod
    def validate_pattern(cls, v: str) -> str:
        lower = v.lower()
        if "http://" in lower or "https://" in lower:
            sample = v.replace("{mode}", "protected")
            if not is_loopback_url(sample):
                raise ValueError(f"Mutation request URL pattern must be relative or loopback: {v}")
        if not (v.startswith("**/") or v.startswith("/") or v.startswith("http://127.0.0.1") or v.startswith("http://localhost")):
            raise ValueError(f"Mutation URL pattern must start with '**/', '/', or loopback origin: {v}")
        return v


class BusinessInvariantSpec(BaseModel):
    """Explicit invariant evaluated by the independent verifier."""

    invariant_id: str = Field(..., min_length=2, max_length=100)
    description: str = Field(..., min_length=4, max_length=300)
    expected_min_count: int = Field(default=1, ge=0, le=100)
    expected_max_count: int = Field(default=1, ge=1, le=100)
    subject_label: str = Field(default="record", min_length=1, max_length=64)


class WorkflowConfig(BaseModel):
    """Validated declarative workflow configuration targeting an authorized local app."""

    workflow_id: str = Field(..., min_length=2, max_length=64)
    name: str = Field(..., min_length=3, max_length=120)
    description: str = Field(..., min_length=10, max_length=500)
    is_reference_fixture: bool = True
    target_url_template: str = Field(..., min_length=5, max_length=250)
    allowed_origins: list[str] = Field(..., min_length=1)
    supported_modes: list[SandboxMode] = Field(default_factory=lambda: ["vulnerable", "protected"])
    default_inputs: dict[str, str | int] = Field(default_factory=dict)

    logical_operation_id_selector: str = Field(..., min_length=2, max_length=200)
    logical_operation_id_prefix: str = Field(default="op-", min_length=1, max_length=32)
    status_container_selector: str = Field(..., min_length=2, max_length=200)
    status_headline_selector: str = Field(..., min_length=2, max_length=200)
    status_details_selector: str = Field(..., min_length=2, max_length=200)
    submit_button_selector: str = Field(..., min_length=2, max_length=200)
    retry_button_selector: str = Field(..., min_length=2, max_length=200)

    prepare_steps: list[BrowserStep] = Field(default_factory=list)
    mutation_request: MutationRequestSpec
    supported_faults: list[ExperimentName] = Field(..., min_length=1)
    oracle_endpoint_template: str = Field(..., min_length=5, max_length=250)
    oracle_count_field: str = Field(default="committed_count", min_length=1, max_length=64)
    oracle_records_field: str = Field(default="orders", min_length=1, max_length=64)
    business_invariants: list[BusinessInvariantSpec] = Field(..., min_length=1)

    timeout_ms: int = Field(default=15000, ge=1000, le=60000)
    max_permitted_retries: int = Field(default=2, ge=1, le=5)
    cleanup_notes: str = Field(
        default="Close Playwright context/browser and isolate run_id records in SQLite.",
        min_length=4,
        max_length=300,
    )

    @field_validator("workflow_id")
    @classmethod
    def validate_workflow_id(cls, v: str) -> str:
        if not re.fullmatch(r"[a-z0-9_-]+", v):
            raise ValueError("workflow_id must match ^[a-z0-9_-]+$")
        return v

    @field_validator("allowed_origins")
    @classmethod
    def validate_allowed_origins(cls, origins: list[str]) -> list[str]:
        for origin in origins:
            if not is_loopback_url(origin):
                raise ValueError(
                    f"Unauthorized origin '{origin}'. Only loopback origins (127.0.0.1, localhost, ::1) are allowed."
                )
        return [o.rstrip("/") for o in origins]

    @field_validator("target_url_template")
    @classmethod
    def validate_target_url_template(cls, v: str) -> str:
        if v.startswith("{base_url}"):
            return v
        sample = v.replace("{mode}", "protected").replace("{run_id}", "run-check")
        if not is_loopback_url(sample):
            raise ValueError(
                f"target_url_template must use {{base_url}} or a loopback URL, got: {v}"
            )
        return v

    @field_validator("oracle_endpoint_template")
    @classmethod
    def validate_oracle_endpoint(cls, v: str) -> str:
        if v.startswith("/"):
            return v
        sample = (
            v.replace("{base_url}", "http://127.0.0.1:8001")
            .replace("{mode}", "protected")
            .replace("{run_id}", "run-check")
            .replace("{logical_operation_id}", "op-check")
        )
        if not is_loopback_url(sample):
            raise ValueError(f"oracle_endpoint_template must be relative or loopback: {v}")
        return v

    def resolve_target_url(
        self,
        *,
        base_url: str,
        mode: SandboxMode,
        run_id: str,
        authorized_base_url: str | None = None,
    ) -> str:
        """Resolve and strictly verify target URL belongs to an allowed loopback origin."""
        cleaned_base = base_url.rstrip("/")
        resolved = self.target_url_template.format(
            base_url=cleaned_base,
            mode=mode,
            run_id=run_id,
        )
        if not is_loopback_url(resolved):
            raise ValueError(f"Resolved target URL is not loopback: {resolved}")
        allowed = list(self.allowed_origins)
        if (
            authorized_base_url
            and self.target_url_template.startswith("{base_url}")
            and cleaned_base == authorized_base_url.rstrip("/")
            and is_loopback_url(authorized_base_url)
        ):
            allowed.append(cleaned_base)
        if not any(resolved.startswith(origin) for origin in allowed):
            raise ValueError(
                f"Resolved target URL '{resolved}' is outside allowed_origins {self.allowed_origins}"
            )
        return resolved

    def resolve_mutation_pattern(self, mode: SandboxMode) -> str:
        return self.mutation_request.url_pattern_template.format(mode=mode)

    def resolve_oracle_url(
        self,
        *,
        base_url: str,
        mode: SandboxMode,
        run_id: str,
        logical_operation_id: str,
    ) -> str:
        path_or_url = self.oracle_endpoint_template.format(
            base_url=base_url.rstrip("/"),
            mode=mode,
            run_id=run_id,
            logical_operation_id=logical_operation_id,
        )
        if path_or_url.startswith("/"):
            full = f"{base_url.rstrip('/')}{path_or_url}"
        else:
            full = path_or_url
        if not is_loopback_url(full):
            raise ValueError(f"Resolved oracle URL is not loopback: {full}")
        return full
