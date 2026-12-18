# FAULTLINE Atlassian MCP Server Skill

Connect compatible MCP clients (Rovo Studio, Claude, Cursor, Antigravity) to FAULTLINE's Atlassian Forge MCP server (`rovo:mcp` module `faultline-mcp-server`).

## Exposed Tools

1. **`get-issue-investigation-context`** (`actionVerb: GET`) — Read live Jira issue context, acceptance criteria provenance, historical investigations, and Release Confidence assessment.
2. **`recommend-investigation`** (`actionVerb: GET`) — Map extracted Jira requirements against registered authorized FAULTLINE workflows and invariants. Returns `"No supported investigation available."` if no workflow matches.
3. **`start-investigation`** (`actionVerb: CREATE`) — Start an asynchronous Playwright fault-injection experiment on an authorized workflow. Always obtain user approval first.
4. **`get-investigation-status`** (`actionVerb: GET`) — Poll execution progress, chronological browser/oracle events, independent database verification, and Release Confidence status.
5. **`inspect-verified-finding`** (`actionVerb: GET`) — Inspect classified bug findings, expected vs observed persisted record counts, and captured evidence metadata.
6. **`reproduce-finding`** (`actionVerb: CREATE`) — Re-run an investigation (`repeatCount: 1..5`, optional `compareProtected`) to verify deterministic reproducibility.
7. **`compare-protected-execution`** (`actionVerb: CREATE`) — Execute the matching fault strategy in `protected` idempotent mode for Condition Parity comparison.
8. **`publish-jira-bug`** (`actionVerb: CREATE`) — Always call with `confirmPublish: false` first to preview the linked bug draft and duplicate check, then invoke `confirmPublish: true` only after developer approval.

## Recommended Workflow

`get-issue-investigation-context` → `recommend-investigation` → *(User Approval)* → `start-investigation` → poll `get-investigation-status` → `inspect-verified-finding` → `compare-protected-execution` → `publish-jira-bug` (`confirmPublish=false`, then `confirmPublish=true`).
