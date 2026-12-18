import { invoke, router, view } from "@forge/bridge";

export interface ForgeIssueContext {
  issueKey: string | null;
  projectKey: string | null;
  cloudId: string | null;
  isForgeRuntime: boolean;
}

export async function getForgeContext(): Promise<ForgeIssueContext> {
  try {
    const ctx = await view.getContext();
    const ext = (ctx?.extension ?? {}) as {
      issue?: { key?: string };
      project?: { key?: string };
    };
    return {
      issueKey: ext.issue?.key ?? null,
      projectKey: ext.project?.key ?? null,
      cloudId: ctx?.cloudId ?? null,
      isForgeRuntime: true,
    };
  } catch {
    const params = new URLSearchParams(window.location.search);
    return {
      issueKey: params.get("issueKey"),
      projectKey: params.get("projectKey"),
      cloudId: "local-dev",
      isForgeRuntime: false,
    };
  }
}

export async function invokeForgeResolver<T>(
  fnKey: string,
  payload: Record<string, unknown> = {}
): Promise<T> {
  return (await invoke(fnKey, payload)) as T;
}

export async function openJiraUrl(url: string): Promise<void> {
  try {
    await router.open(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
