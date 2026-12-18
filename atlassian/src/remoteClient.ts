import { invokeRemote } from "@forge/api";

const REMOTE_KEY = "faultline-remote";

export async function callFaultlineRemote<T>(
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: unknown;
  } = {}
): Promise<T> {
  const method = options.method ?? "GET";
  const localOverride = process.env.FAULTLINE_LOCAL_REMOTE_URL?.trim();

  if (localOverride) {
    const targetUrl = `${localOverride.replace(/\/$/, "")}${path}`;
    const res = await fetch(targetUrl, {
      method,
      headers: {
        Accept: "application/json",
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`FAULTLINE remote error (${res.status}): ${text}`);
    }
    return JSON.parse(text) as T;
  }

  const res = await invokeRemote(REMOTE_KEY, {
    path,
    method,
    headers: {
      Accept: "application/json",
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`FAULTLINE remote error (${res.status}): ${text}`);
  }
  return JSON.parse(text) as T;
}
