import api, { route } from "@forge/api";

export interface LinkedIssueSummary {
  key: string;
  summary: string;
  relationship: string;
  status: string;
}

export interface JiraIssueDetails {
  issue_key: string;
  summary: string;
  description: string;
  acceptance_criteria: string;
  labels: string[];
  issue_type: string;
  project_key: string;
  project_name: string;
  linked_issues: LinkedIssueSummary[];
  browse_url: string;
}

function adfToPlainText(node: unknown): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) {
    return node.map(adfToPlainText).filter(Boolean).join("\n");
  }
  if (typeof node === "object") {
    const obj = node as Record<string, unknown>;
    if (obj.type === "text" && typeof obj.text === "string") {
      return obj.text;
    }
    if (obj.type === "hardBreak") {
      return "\n";
    }
    if (Array.isArray(obj.content)) {
      const inner = obj.content.map(adfToPlainText).filter(Boolean);
      if (obj.type === "listItem") {
        return `- ${inner.join(" ")}`;
      }
      if (obj.type === "paragraph" || obj.type === "heading") {
        return inner.join(" ");
      }
      return inner.join("\n");
    }
  }
  return "";
}

async function discoverAcceptanceCriteriaFieldIds(): Promise<string[]> {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/field`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const fields = (await res.json()) as Array<{ id?: string; name?: string }>;
    return fields
      .filter((f) => f.id && f.name && /acceptance\s*criteria/i.test(f.name))
      .map((f) => f.id as string);
  } catch {
    return [];
  }
}

export async function fetchJiraIssueContext(issueKey: string): Promise<JiraIssueDetails> {
  const [issueRes, acFieldIds] = await Promise.all([
    api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
      headers: { Accept: "application/json" },
    }),
    discoverAcceptanceCriteriaFieldIds(),
  ]);

  if (!issueRes.ok) {
    const text = await issueRes.text();
    throw new Error(`Jira API failed fetching issue ${issueKey} (${issueRes.status}): ${text}`);
  }

  const issue = (await issueRes.json()) as {
    key: string;
    self?: string;
    fields?: Record<string, unknown>;
  };
  const fields = issue.fields ?? {};

  const descriptionText = adfToPlainText(fields.description).trim();
  const acChunks: string[] = [];
  for (const fid of acFieldIds) {
    const raw = fields[fid];
    const parsed = adfToPlainText(raw).trim();
    if (parsed) acChunks.push(parsed);
  }

  const projectObj = (fields.project ?? {}) as { key?: string; name?: string };
  const issueTypeObj = (fields.issuetype ?? {}) as { name?: string };
  const rawLinks = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
  const linked_issues: LinkedIssueSummary[] = [];

  for (const link of rawLinks) {
    const entry = link as {
      type?: { inward?: string; outward?: string; name?: string };
      inwardIssue?: { key?: string; fields?: { summary?: string; status?: { name?: string } } };
      outwardIssue?: { key?: string; fields?: { summary?: string; status?: { name?: string } } };
    };
    const target = entry.outwardIssue ?? entry.inwardIssue;
    if (target?.key) {
      linked_issues.push({
        key: target.key,
        summary: target.fields?.summary ?? "",
        relationship: entry.outwardIssue
          ? entry.type?.outward ?? entry.type?.name ?? "relates to"
          : entry.type?.inward ?? entry.type?.name ?? "related from",
        status: target.fields?.status?.name ?? "",
      });
    }
  }

  const labels = Array.isArray(fields.labels)
    ? fields.labels.filter((l): l is string => typeof l === "string")
    : [];

  let baseOrigin = "";
  if (typeof issue.self === "string") {
    try {
      baseOrigin = new URL(issue.self).origin;
    } catch {
      baseOrigin = "";
    }
  }

  return {
    issue_key: issue.key ?? issueKey,
    summary: typeof fields.summary === "string" ? fields.summary : issueKey,
    description: descriptionText,
    acceptance_criteria: acChunks.join("\n").trim(),
    labels,
    issue_type: issueTypeObj.name ?? "Story",
    project_key: projectObj.key ?? issueKey.split("-")[0] ?? "",
    project_name: projectObj.name ?? "",
    linked_issues,
    browse_url: baseOrigin ? `${baseOrigin}/browse/${issue.key ?? issueKey}` : `/browse/${issueKey}`,
  };
}

export async function discoverBugIssueTypeName(projectKey: string): Promise<string> {
  try {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, {
        headers: { Accept: "application/json" },
      });
    if (res.ok) {
      const data = (await res.json()) as {
        issueTypes?: Array<{ name?: string; subtask?: boolean }>;
        values?: Array<{ name?: string; subtask?: boolean }>;
      };
      const items = data.issueTypes ?? data.values ?? [];
      const bug = items.find((t) => !t.subtask && /bug/i.test(t.name ?? ""));
      if (bug?.name) return bug.name;
      const nonSubtask = items.find((t) => !t.subtask && t.name);
      if (nonSubtask?.name) return nonSubtask.name;
    }
  } catch {
    // Fall back to standard 'Bug' if project metadata endpoint is restricted
  }
  return "Bug";
}

function linesToAdfDocument(text: string) {
  const paragraphs = text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .map((line) => ({
      type: "paragraph",
      content: [{ type: "text", text: line.replace(/^h[1-6]\.\s*/, "") }],
    }));

  return {
    type: "doc",
    version: 1,
    content: paragraphs.length > 0 ? paragraphs : [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

export async function createLinkedJiraBug(params: {
  sourceIssueKey: string;
  projectKey: string;
  issueTypeName?: string;
  summary: string;
  descriptionText: string;
}): Promise<{ bug_issue_key: string; bug_issue_url: string }> {
  const resolvedType =
    params.issueTypeName && params.issueTypeName.trim()
      ? params.issueTypeName.trim()
      : await discoverBugIssueTypeName(params.projectKey);

  const createRes = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      fields: {
        project: { key: params.projectKey },
        issuetype: { name: resolvedType },
        summary: params.summary,
        description: linesToAdfDocument(params.descriptionText),
        labels: ["faultline-verified"],
      },
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to create Jira Bug (${createRes.status}): ${errText}`);
  }

  const created = (await createRes.json()) as { id: string; key: string; self?: string };
  const bugKey = created.key;

  // Link newly created bug back to the source requirement issue without mutating source issue status
  try {
    await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: { name: "Relates" },
        inwardIssue: { key: bugKey },
        outwardIssue: { key: params.sourceIssueKey },
      }),
    });
  } catch {
    // Non-fatal if project lacks 'Relates' link type; bug record itself is persisted
  }

  let bugUrl = `/browse/${bugKey}`;
  if (created.self) {
    try {
      bugUrl = `${new URL(created.self).origin}/browse/${bugKey}`;
    } catch {
      bugUrl = `/browse/${bugKey}`;
    }
  }

  return { bug_issue_key: bugKey, bug_issue_url: bugUrl };
}
