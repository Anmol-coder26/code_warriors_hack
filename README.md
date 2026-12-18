# FAULTLINE — Autonomous Software Resilience Testing Platform

**CodeWarriors India 2026 — National Hackathon**  
**Contributors:** Anmol & Harsh

FAULTLINE investigates what happens when real-world failures interrupt an application workflow—such as post-commit response loss, pre-request network drops, delayed responses, accidental double submissions, or page refreshes mid-transaction. It executes controlled faults in an isolated Chromium browser via Playwright, independently verifies resulting server/database state against explicit business invariants, and generates evidence-backed bug reports.

> **Status:** Active Development (Session 01). Not production-ready. All findings come from actual executed experiments against the local loopback sandbox.

## Repository Structure

```text
code_warriors_hack/
├── backend/
│   ├── app/
│   │   ├── api/            # FastAPI routes and schemas
│   │   ├── core/           # Settings and configuration
│   │   ├── database/       # Run history & evidence SQLite persistence
│   │   ├── models/         # Pydantic domain models
│   │   ├── engine/
│   │   │   ├── browser/    # Playwright Chromium runner & loopback guard
│   │   │   ├── faults/     # Reusable fault injection strategies
│   │   │   ├── verification/ # Independent invariant verifier
│   │   │   └── experiments/  # Experiment definitions & orchestration
│   │   ├── agent/          # Bounded AI / deterministic experiment planner
│   │   ├── reporting/      # Sanitized JSON & Markdown bug report generator
│   │   └── main.py         # FastAPI application entrypoint
│   ├── tests/              # Unit, integration, and real Playwright E2E tests
│   ├── requirements.txt
│   └── .env.example
├── sandbox/                # Controlled dual-mode ordering app (vulnerable vs protected)
├── frontend/               # React + TypeScript + Vite + Tailwind workspace
├── docs/                   # API contract & Session 01 handoff docs
├── scripts/                # Local setup & reproduction helpers
├── artifacts/              # Runtime screenshots, logs, and sanitized evidence (gitignored)
├── CONTRIBUTING.md
├── AGENTS.md
└── PROGRESS.md
```

## Setup & Reproduction

Detailed startup, environment setup (Windows & macOS/Linux), and experiment reproduction steps will be updated here as each milestone is verified.
