# AGENTS.md — Engineering Rules for Autonomous & Human Contributors

## Non-Negotiable Integrity Rules

1. **Zero Fabrication:** Never hardcode passing outcomes, invent metrics, fabricate bug reports or screenshots, or fake AI responses.
2. **Evidence-Based Statuses Only:** Every run and verification result must reflect actual runtime observations and use one of: `passed`, `failed`, `blocked`, `inconclusive`, `not_executed`.
3. **Independent Verification:** The verifier—not browser UI text and not any LLM—determines `passed` vs `failed` by querying actual persisted database records against explicit business invariants.
4. **Inconclusive Guard:** In `post_commit_response_loss`, if the initial request did not commit to the database before the response was aborted, the run MUST be marked `inconclusive`.
5. **Loopback Safety Only:** Playwright navigation and network traffic must be strictly restricted to loopback (`127.0.0.1`, `localhost`, `::1`). Never target external websites or live payment endpoints.
6. **Secret Hygiene:** Never commit `.env`, API keys, credentials, or sensitive headers in reports or evidence logs.
7. **Honest AI Mode:** If `GEMINI_API_KEY` is not set, run in `deterministic_planner` mode and label it honestly. Never claim a deterministic planner is an LLM.

## Architecture Separation

- `sandbox/`: Controlled local test target (`vulnerable` vs `protected` idempotency modes) with persistent SQLite and read-only oracle endpoint.
- `backend/app/engine/`: Deterministic Playwright runner, fault strategies, and independent verifier.
- `backend/app/agent/`: Bounded tool-calling planner (Gemini + deterministic fallback) strictly restricted to allowlisted tools.
- `backend/app/api/`: FastAPI contract consumed by `frontend/`.
- `backend/app/reporting/`: Sanitized JSON & Markdown report generation.

## Standard Verification Command

```powershell
.\.venv\Scripts\pytest backend/tests -v
```
