"""Self-contained HTML UI for the FAULTLINE dual-mode ordering sandbox."""

from __future__ import annotations

import html
import json


def render_order_page(mode: str, run_id: str, catalog: dict[str, int]) -> str:
    """Render the self-contained sandbox ordering interface (no external assets)."""
    safe_mode = html.escape(mode)
    safe_run_id = html.escape(run_id)
    mode_label = "MODE A: VULNERABLE (No Idempotency)" if mode == "vulnerable" else "MODE B: PROTECTED (Atomic Idempotency)"
    badge_color = "#b91c1c" if mode == "vulnerable" else "#15803d"

    options_html = "\n".join(
        f'<option value="{html.escape(name)}">{html.escape(name)} (${cents / 100:.2f})</option>'
        for name, cents in catalog.items()
    )

    config_json = json.dumps({"mode": mode, "runId": run_id, "catalog": catalog})

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FAULTLINE Sandbox — {safe_mode.upper()}</title>
  <style>
    :root {{
      color-scheme: dark;
      --bg: #0f172a;
      --panel: #1e293b;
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
    .container {{
      max-width: 860px;
      margin: 0 auto;
      display: grid;
      gap: 20px;
    }}
    .card {{
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 20px;
    }}
    .header {{
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
    }}
    .badge {{
      padding: 6px 12px;
      border-radius: 999px;
      font-weight: 700;
      font-size: 12px;
      letter-spacing: 0.04em;
      background: {badge_color};
      color: #fff;
    }}
    .meta {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 12px;
      margin-top: 12px;
      font-size: 13px;
      color: var(--muted);
    }}
    .mono {{
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: var(--text);
      word-break: break-all;
    }}
    label {{
      display: block;
      font-size: 13px;
      color: var(--muted);
      margin-bottom: 6px;
    }}
    input, select {{
      width: 100%;
      padding: 10px 12px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: #0b1220;
      color: var(--text);
      font-size: 14px;
      margin-bottom: 14px;
    }}
    .actions {{
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 4px;
    }}
    button {{
      padding: 10px 16px;
      border-radius: 6px;
      border: 1px solid transparent;
      font-weight: 600;
      cursor: pointer;
      font-size: 14px;
    }}
    button.primary {{
      background: var(--accent);
      color: #082f49;
    }}
    button.retry {{
      background: var(--warn);
      color: #451a03;
    }}
    button.secondary {{
      background: transparent;
      border-color: var(--border);
      color: var(--text);
    }}
    button:disabled {{
      opacity: 0.5;
      cursor: not-allowed;
    }}
    .status-box {{
      padding: 14px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: #0b1220;
    }}
    .status-box[data-status="success"] {{
      border-color: var(--ok);
    }}
    .status-box[data-status="error"] {{
      border-color: var(--err);
    }}
    .status-box[data-status="submitting"] {{
      border-color: var(--warn);
    }}
    table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }}
    th, td {{
      text-align: left;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
    }}
    th {{
      color: var(--muted);
      font-weight: 600;
    }}
    .hidden {{ display: none; }}
  </style>
</head>
<body>
  <div class="container">
    <div class="card">
      <div class="header">
        <div>
          <h1 style="margin: 0; font-size: 20px;">FAULTLINE Ordering Sandbox</h1>
          <p style="margin: 4px 0 0; color: var(--muted); font-size: 13px;">
            Controlled local ordering target for fault injection and idempotency verification.
          </p>
        </div>
        <span class="badge" data-testid="sandbox-mode-badge">{html.escape(mode_label)}</span>
      </div>
      <div class="meta">
        <div>Run ID: <span class="mono" data-testid="run-id-display">{safe_run_id}</span></div>
        <div>Logical Operation ID: <span class="mono" data-testid="logical-op-id">initializing...</span></div>
      </div>
    </div>

    <div class="card">
      <h2 style="margin-top: 0; font-size: 16px;">Place Order</h2>
      <form id="order-form">
        <label for="item-select">Item</label>
        <select id="item-select" data-testid="item-select">
          {options_html}
        </select>

        <label for="quantity-input">Quantity</label>
        <input id="quantity-input" data-testid="quantity-input" type="number" min="1" max="50" value="1" required />

        <label for="note-input">Customer Note</label>
        <input id="note-input" data-testid="note-input" type="text" placeholder="Optional delivery note" maxlength="120" />

        <div class="actions">
          <button type="submit" class="primary" id="submit-order-btn" data-testid="submit-order-btn">
            Submit Order
          </button>
          <button type="button" class="retry hidden" id="retry-order-btn" data-testid="retry-order-btn">
            Retry Same Operation
          </button>
          <button type="button" class="secondary" id="new-order-btn" data-testid="new-order-btn">
            New Logical Operation
          </button>
        </div>
      </form>
    </div>

    <div class="card">
      <h2 style="margin-top: 0; font-size: 16px;">Transaction Status</h2>
      <div class="status-box" id="order-status" data-testid="order-status" data-status="idle">
        <div id="status-headline" data-testid="status-headline" style="font-weight: 700;">Ready to submit order</div>
        <div id="order-result-details" data-testid="order-result-details" style="margin-top: 6px; font-size: 13px; color: var(--muted);">
          No request dispatched yet for this logical operation.
        </div>
      </div>
    </div>

    <div class="card">
      <h2 style="margin-top: 0; font-size: 16px;">Committed Orders in Run (<span id="order-count" data-testid="run-order-count">0</span>)</h2>
      <table>
        <thead>
          <tr>
            <th>Order ID</th>
            <th>Logical Operation ID</th>
            <th>Item</th>
            <th>Qty</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody id="order-history-list" data-testid="order-history-list">
          <tr><td colspan="5" style="color: var(--muted);">No committed orders loaded.</td></tr>
        </tbody>
      </table>
    </div>
  </div>

  <script>
    const CONFIG = {config_json};
    const STORAGE_KEY = `faultline_op_${{CONFIG.mode}}_${{CONFIG.runId}}`;

    function generateOpId() {{
      if (window.crypto && typeof window.crypto.randomUUID === "function") {{
        return "op-" + window.crypto.randomUUID();
      }}
      return "op-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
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

    let currentOpId = loadOrCreateOpId();

    function setStatus(status, headline, details, showRetry = false) {{
      const box = document.getElementById("order-status");
      box.setAttribute("data-status", status);
      document.getElementById("status-headline").textContent = headline;
      document.getElementById("order-result-details").textContent = details;
      const retryBtn = document.getElementById("retry-order-btn");
      if (showRetry) {{
        retryBtn.classList.remove("hidden");
      }} else {{
        retryBtn.classList.add("hidden");
      }}
    }}

    async function refreshOrderHistory() {{
      try {{
        const resp = await fetch(`/api/${{CONFIG.mode}}/orders?run_id=${{encodeURIComponent(CONFIG.runId)}}`);
        if (!resp.ok) return;
        const data = await resp.json();
        const orders = data.orders || [];
        document.getElementById("order-count").textContent = String(orders.length);
        const tbody = document.getElementById("order-history-list");
        if (orders.length === 0) {{
          tbody.innerHTML = '<tr><td colspan="5" style="color: var(--muted);">No committed orders for this run.</td></tr>';
          return;
        }}
        tbody.innerHTML = orders.map((o) => `
          <tr>
            <td class="mono">${{o.order_id}}</td>
            <td class="mono">${{o.logical_operation_id}}</td>
            <td>${{o.item_name}}</td>
            <td>${{o.quantity}}</td>
            <td>$${{(o.total_cents / 100).toFixed(2)}}</td>
          </tr>
        `).join("");
      }} catch (err) {{
        console.error("Failed to refresh order history:", err);
      }}
    }}

    async function dispatchOrder(isRetry) {{
      const itemName = document.getElementById("item-select").value;
      const quantity = parseInt(document.getElementById("quantity-input").value, 10) || 1;
      const customerNote = document.getElementById("note-input").value || "";
      const submitBtn = document.getElementById("submit-order-btn");

      // Both modes share identical UI dispatch logic so experiments isolate backend idempotency.

      setStatus(
        "submitting",
        isRetry ? "Retrying order submission..." : "Submitting order...",
        `Sending logical operation ${{currentOpId}} to /api/${{CONFIG.mode}}/orders`,
        false
      );

      try {{
        const resp = await fetch(`/api/${{CONFIG.mode}}/orders`, {{
          method: "POST",
          headers: {{ "Content-Type": "application/json" }},
          body: JSON.stringify({{
            run_id: CONFIG.runId,
            logical_operation_id: currentOpId,
            item_name: itemName,
            quantity: quantity,
            customer_note: customerNote,
          }}),
        }});

        if (!resp.ok) {{
          const errText = await resp.text();
          setStatus(
            "error",
            `Order failed with HTTP ${{resp.status}}`,
            errText || "Server returned an error response. You may retry the operation.",
            true
          );
          return;
        }}

        const data = await resp.json();
        const replayText = data.idempotent_replay ? " (idempotent replay of existing order)" : "";
        setStatus(
          "success",
          `Order Confirmed: ${{data.order.order_id}}${{replayText}}`,
          `Logical Op: ${{data.order.logical_operation_id}} | Total: $${{(data.order.total_cents / 100).toFixed(2)}}`,
          false
        );
        await refreshOrderHistory();
      }} catch (err) {{
        console.error("Network or response error during order submission:", err);
        setStatus(
          "error",
          "Ambiguous Network Failure — Response Not Received",
          `Could not confirm whether order ${{currentOpId}} succeeded (${{err.message}}). Click 'Retry Same Operation' to retry.`,
          true
        );
      }} finally {{
        submitBtn.disabled = false;
      }}
    }}

    document.getElementById("order-form").addEventListener("submit", async (e) => {{
      e.preventDefault();
      await dispatchOrder(false);
    }});

    document.getElementById("retry-order-btn").addEventListener("click", async () => {{
      await dispatchOrder(true);
    }});

    document.getElementById("new-order-btn").addEventListener("click", () => {{
      currentOpId = generateOpId();
      sessionStorage.setItem(STORAGE_KEY, currentOpId);
      document.querySelector('[data-testid="logical-op-id"]').textContent = currentOpId;
      setStatus("idle", "Ready to submit new order", `Prepared fresh logical operation ${{currentOpId}}`, false);
    }});

    refreshOrderHistory();
  </script>
</body>
</html>
"""
