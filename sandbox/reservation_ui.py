"""Self-contained HTML UI for the FAULTLINE limited-capacity reservation fixture."""

from __future__ import annotations

import html
import json


def render_reservation_page(mode: str, run_id: str, slots: dict[str, int]) -> str:
    safe_mode = html.escape(mode)
    safe_run_id = html.escape(run_id)
    badge_color = "#b91c1c" if mode == "vulnerable" else "#15803d"
    mode_label = (
        "MODE A: VULNERABLE (Double Capacity Drain)"
        if mode == "vulnerable"
        else "MODE B: PROTECTED (Atomic Idempotent Reservation)"
    )
    options_html = "\n".join(
        f'<option value="{html.escape(name)}">{html.escape(name)} (Capacity: {cap} seats)</option>'
        for name, cap in slots.items()
    )
    config_json = json.dumps({"mode": mode, "runId": run_id, "slots": slots})

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FAULTLINE Reservation Fixture — {safe_mode.upper()}</title>
  <style>
    :root {{
      color-scheme: dark;
      --bg: #0b1120;
      --panel: #172033;
      --border: #334155;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --ok: #22c55e;
      --err: #ef4444;
      --warn: #f59e0b;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      padding: 24px;
    }}
    .container {{ max-width: 820px; margin: 0 auto; display: grid; gap: 18px; }}
    .card {{ background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 20px; }}
    .header {{ display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }}
    .badge {{ padding: 6px 12px; border-radius: 999px; font-weight: 700; font-size: 12px; background: {badge_color}; color: #fff; }}
    .mono {{ font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; }}
    label {{ display: block; font-size: 13px; color: var(--muted); margin-bottom: 6px; }}
    input, select {{
      width: 100%; padding: 10px 12px; border-radius: 6px; border: 1px solid var(--border);
      background: #090e1a; color: var(--text); font-size: 14px; margin-bottom: 14px;
    }}
    .actions {{ display: flex; gap: 10px; flex-wrap: wrap; }}
    button {{ padding: 10px 16px; border-radius: 6px; border: 1px solid transparent; font-weight: 600; cursor: pointer; }}
    button.primary {{ background: var(--accent); color: #082f49; }}
    button.retry {{ background: var(--warn); color: #451a03; }}
    .status-box {{ padding: 14px; border-radius: 8px; border: 1px solid var(--border); background: #090e1a; }}
    .status-box[data-status="success"] {{ border-color: var(--ok); }}
    .status-box[data-status="error"] {{ border-color: var(--err); }}
    .status-box[data-status="submitting"] {{ border-color: var(--warn); }}
    .hidden {{ display: none; }}
  </style>
</head>
<body>
  <div class="container">
    <div class="card">
      <div class="header">
        <div>
          <h1 style="margin:0;font-size:20px;">FAULTLINE Capacity Reservation Fixture</h1>
          <p style="margin:4px 0 0;color:var(--muted);font-size:13px;">
            Controlled local fixture verifying that one logical reservation never consumes capacity twice.
          </p>
        </div>
        <span class="badge" data-testid="sandbox-mode-badge">{html.escape(mode_label)}</span>
      </div>
      <div style="margin-top:12px;font-size:13px;color:var(--muted);display:grid;gap:6px;">
        <div>Run ID: <span class="mono" data-testid="run-id-display">{safe_run_id}</span></div>
        <div>Logical Operation ID: <span class="mono" data-testid="logical-op-id">initializing...</span></div>
      </div>
    </div>

    <div class="card">
      <form id="reservation-form">
        <label for="slot-select">Resource Slot</label>
        <select id="slot-select" data-testid="slot-select">
          {options_html}
        </select>

        <label for="seats-input">Seats / Units</label>
        <input id="seats-input" data-testid="seats-input" type="number" min="1" max="5" value="2" required />

        <label for="requester-input">Requester</label>
        <input id="requester-input" data-testid="requester-input" type="text" value="FAULTLINE QA" maxlength="100" />

        <div class="actions">
          <button type="submit" class="primary" id="submit-reservation-btn" data-testid="submit-reservation-btn">
            Reserve Capacity
          </button>
          <button type="button" class="retry hidden" id="retry-reservation-btn" data-testid="retry-reservation-btn">
            Retry Same Reservation
          </button>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="status-box" id="reservation-status" data-testid="reservation-status" data-status="idle">
        <div id="status-headline" data-testid="status-headline" style="font-weight:700;">Ready to reserve capacity</div>
        <div id="reservation-result-details" data-testid="reservation-result-details" style="margin-top:6px;font-size:13px;color:var(--muted);">
          No reservation request sent yet.
        </div>
      </div>
    </div>
  </div>

  <script>
    const CONFIG = {config_json};
    const STORAGE_KEY = `faultline_res_op_${{CONFIG.mode}}_${{CONFIG.runId}}`;

    function generateOpId() {{
      if (window.crypto && typeof window.crypto.randomUUID === "function") {{
        return "resop-" + window.crypto.randomUUID();
      }}
      return "resop-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
    }}

    function loadOrCreateOpId() {{
      let opId = sessionStorage.getItem(STORAGE_KEY);
      if (!opId) {{
        opId = generateOpId();
        sessionStorage.setItem(STORAGE_KEY, opId);
      }}
      document.querySelector('[data-testid="logical-op-id"]').textContent = opId;
      return opId;
    }}

    const currentOpId = loadOrCreateOpId();

    function setStatus(status, headline, details, showRetry = false) {{
      const box = document.getElementById("reservation-status");
      box.setAttribute("data-status", status);
      document.getElementById("status-headline").textContent = headline;
      document.getElementById("reservation-result-details").textContent = details;
      const retryBtn = document.getElementById("retry-reservation-btn");
      if (showRetry) retryBtn.classList.remove("hidden");
      else retryBtn.classList.add("hidden");
    }}

    async function dispatchReservation(isRetry) {{
      const slotName = document.getElementById("slot-select").value;
      const seats = parseInt(document.getElementById("seats-input").value, 10) || 1;
      const requesterName = document.getElementById("requester-input").value || "Anonymous";

      setStatus(
        "submitting",
        isRetry ? "Retrying reservation..." : "Submitting reservation...",
        `Sending ${{currentOpId}} for ${{seats}} seat(s) in ${{slotName}}`,
        false
      );

      try {{
        const resp = await fetch(`/api/reservations/${{CONFIG.mode}}/reserve`, {{
          method: "POST",
          headers: {{ "Content-Type": "application/json" }},
          body: JSON.stringify({{
            run_id: CONFIG.runId,
            logical_operation_id: currentOpId,
            slot_name: slotName,
            seats: seats,
            requester_name: requesterName,
          }}),
        }});

        if (!resp.ok) {{
          const errText = await resp.text();
          setStatus(
            "error",
            `Reservation failed with HTTP ${{resp.status}}`,
            errText || "Server error; you may retry the same reservation.",
            true
          );
          return;
        }}

        const data = await resp.json();
        const replayText = data.idempotent_replay ? " (idempotent replay)" : "";
        setStatus(
          "success",
          `Reservation Confirmed: ${{data.reservation.reservation_id}}${{replayText}}`,
          `Reserved ${{data.reservation.seats}} seat(s) | Slot usage: ${{data.reserved_seats}}/${{data.total_capacity}}`,
          false
        );
      }} catch (err) {{
        setStatus(
          "error",
          "Ambiguous Network Failure — Reservation Status Unknown",
          `Response lost (${{err.message}}). Click Retry to retry ${{currentOpId}}.`,
          true
        );
      }}
    }}

    document.getElementById("reservation-form").addEventListener("submit", async (e) => {{
      e.preventDefault();
      await dispatchReservation(false);
    }});

    document.getElementById("retry-reservation-btn").addEventListener("click", async () => {{
      await dispatchReservation(true);
    }});
  </script>
</body>
</html>
"""
