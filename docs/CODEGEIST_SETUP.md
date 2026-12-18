# FAULTLINE for Codegeist 2026 — Architecture, Setup & Deployment Guide

**Branch:** `feat/codegeist-integration` (cleanly branched from verified combined baseline `a6ea560`, which descends from `feat/faultline-engine` `e70bc7e`)  
**Product:** **FAULTLINE — AI-Powered Release Confidence for Jira**  
**Hackathon Tracks:** Primary: *Apps for Software Teams* · Target Bonuses: *Best App with Atlassian MCP*, *Best Rovo Agent*

---

## 1. Preserved Foundation + Codegeist Pivot Architecture

1. **Preserved Investigation Engine (`backend/`, `sandbox/`, `workflows/`, `frontend/`):**
   - Existing Playwright fault-injection engine, declarative workflows (`ordering_sandbox`, `reservation_sandbox`), SQLite oracle verification, Evidence Explorer, and `PRODUCTIZATION_HANDOFF.md` work remain intact (`25` existing tests + `3` new Forge integration tests = `28` passing tests).
2. **New Jira-Native Forge Layer (`atlassian/` & `backend/app/atlassian/`):**
   - `atlassian/manifest.yml`: Declares `jira:issuePanel`, `jira:globalPage`, `rovo:agent` (`FAULTLINE Release Agent`), `rovo:mcp` (`faultline-mcp-server`), `8` `action` modules, `function` resolvers, `remotes` (`faultline-remote`), and scoped permissions (`read:jira-work`, `write:jira-work`, `read:me`).
   - `atlassian/src/`:
     - `jiraClient.ts`: Reads live Jira issue summary, ADF description, discovered *Acceptance Criteria* custom fields (no hardcoded custom field IDs), labels, linked issues, project Bug issue type discovery, and creates linked Jira Bugs (`POST /rest/api/3/issue` + `Relates` issue link) strictly after user confirmation without modifying the source issue.
     - `remoteClient.ts`: Calls FAULTLINE Remote via `@forge/api` `invokeRemote("faultline-remote", ...)`.
     - `handlers.ts` & `index.ts`: Implements UI resolvers + all 8 `rovo:mcp` / `rovo:agent` actions cleanly.
   - `atlassian/ui-src/`: Builds React + `@forge/bridge` Custom UI bundles into `atlassian/static/issue-panel/` and `atlassian/static/workbench/` with relative asset paths (`base: "./"`).
   - `backend/app/atlassian/`:
     - `auth.py`: Verifies official Atlassian Forge Invocation Tokens (`Authorization: Bearer <FIT>`) via RS256 JWKS (`https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json`), validating `iss == "forge/invocation-token"`, `aud == FORGE_APP_ID`, `app.id`, and `exp`, binding `installation_id` strictly from verified claims.
     - `mapper.py`: Extracts Jira requirement statements with exact provenance (`acceptance_criteria`, `description`, `summary`) and maps against `WorkflowRegistry` invariants (deterministic mapper or validated Gemini structured output when `GEMINI_API_KEY` is configured), returning `"No supported investigation available."` if incompatible.
     - `store.py` & `routes.py`: Enforces per-installation SQLite isolation (`forge_investigations`, `jira_bug_links`), rate limiting (`FORGE_RATE_LIMIT_RPM`), hourly budgets (`FORGE_MAX_RUNS_PER_INSTALL_HOUR`), conditional Release Confidence assessments (`VERIFIED FOR TESTED CONDITIONS`, `INVARIANT VIOLATED`, `INCONCLUSIVE`, `NOT TESTED`), and duplicate bug prevention.

---

## 2. Verification Status (Local Build & Automated Tests)

- **Pytest Suite (`.\.venv\Scripts\pytest.exe backend/tests -v --tb=short`):** Verified against 25 core tests + 3 Forge Remote integration tests (`test_forge_integration.py` covering RS256 FIT validation, Jira requirement-to-invariant mapping, unsupported issues, Playwright fault execution, tenant isolation, duplicate bug prevention, and protected comparison).
- **Forge TypeScript & Custom UI Build (`cd atlassian && npm run build`):** Verified clean compilation of `src/*.ts` -> `dist/*.js` and Custom UI bundles (`static/issue-panel/index.html`, `static/workbench/index.html`).
- **Forge Manifest Schema Check:** Verified `atlassian/manifest.yml` against `@forge/manifest`'s `manifest-schema.json` (`AJV valid: true`).
- **Live Cloud Registration/Deploy (`Blocked on Credentials & HTTPS Host`):** Live `forge register`, `forge deploy`, `forge install`, external Atlassian site execution, and public HTTPS container hosting cannot be completed offline without team Atlassian Cloud credentials and a hosting account.

---

## 3. Step-by-Step Deployment Checklist (For Team Execution)

### Step A — Deploy FAULTLINE Remote (HTTPS + Playwright Container)
Deploy the root `Dockerfile` (which boots both the isolated loopback sandbox on `127.0.0.1:8001` and FastAPI Remote on `$PORT`) to Cloud Run, Railway, Render, or Fly.io with environment variables:
```env
FORGE_AUTH_REQUIRED=true
FORGE_APP_ID=ari:cloud:ecosystem::app/<YOUR_FORGE_APP_UUID>
SANDBOX_BASE_URL=http://127.0.0.1:8001
PLAYWRIGHT_HEADLESS=true
# Optional: set GEMINI_API_KEY only in server env (never in frontend/atlassian UI)
```

### Step B — Register & Deploy Forge App to Atlassian Cloud
> Note: `@forge/cli@14.2.0` works on Node `v22.23.1`; upgrading Node to `>=22.23.4` or `^24.22.1` allows upgrading to `@forge/cli@16.2.0`.

1. Authenticate with Atlassian API token:
   ```powershell
   cd atlassian
   npx forge login
   ```
2. Register the app under the team's Atlassian developer account (updates `app.id` in `manifest.yml`):
   ```powershell
   npx forge register
   ```
3. Update `atlassian/manifest.yml`:
   - Set `remotes[0].baseUrl` to your deployed HTTPS Remote URL (for example `https://faultline-remote.up.railway.app`).
   - Copy the generated `app.id` into your HTTPS backend's `FORGE_APP_ID` env var.
   - If using `app.rovo` discovery metadata on newer Forge CLI versions (required Jan 5, 2027+), add `app.rovo` when running `@forge/cli@16.2.0+`.
4. Build, lint, deploy, and install on your Atlassian Cloud development site:
   ```powershell
   npm run build
   npx forge lint
   npx forge deploy -e production
   npx forge install -e production --site <your-site>.atlassian.net --product jira
   ```
5. Enable judge installation sharing & external MCP:
   - In **Atlassian Developer Console** → *Distribution*, enable **Sharing** to generate the judge installation link.
   - In **Atlassian Administration** → *Apps* → *Sites* → *Connected apps*, enable MCP tool exposure for external MCP clients (`atlassian/SKILL.md`).

---

## 4. Judge Journey Checklist (No Seeded Results)

On a fresh Jira project with empty FAULTLINE history:
1. Create a Jira Story describing retry safety (e.g., *"Retrying a checkout order after a lost HTTP response must commit at most one order"*).
2. Open **FAULTLINE Release Confidence** in the Jira issue panel -> confirm extracted requirement provenance (`Description` or `Acceptance Criteria`) and proposed invariant (`one_order_per_logical_operation`).
3. Click **Approve & Run Investigation** -> wait for polling completion -> observe **INVARIANT VIOLATED** (`observed 2 > expected max 1`) and captured browser evidence.
4. Click **Preview Linked Jira Bug** -> review draft -> click **Confirm & Create Linked Bug** -> verify the new Jira Bug links back cleanly while keeping the source Story unchanged.
5. Click **Compare Protected** -> verify `actual_count = 1` and updated **VERIFIED FOR TESTED CONDITIONS** status scoped strictly to tested conditions.
6. Demonstrate **FAULTLINE Release Agent** in Rovo Chat and MCP tool calls (`get-issue-investigation-context`, `recommend-investigation`, `get-investigation-status`, etc.).
