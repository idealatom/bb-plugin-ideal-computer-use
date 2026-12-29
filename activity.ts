import type { PluginBrowserBbSdk } from "@get-bb/plugin-sdk/app";

type Events = PluginBrowserBbSdk["threads"]["events"];
type EventRow = Awaited<ReturnType<Events["list"]>>[number];
type Item = Extract<EventRow, { type: "item/completed" }>["data"]["item"];
type Call = Extract<Item, { type: "toolCall" }>;
type RunEntry = {
  item: Call;
  seq: number;
  providerThreadId: string;
  createdAt: number;
};

export type Action = {
  seq: number;
  id: string;
  title: string;
  status: Call["status"];
  durationMs?: number;
  target?: string;
};

const browsers = new Map([
  ["chrome", "Chrome"], ["edge", "Edge"], ["iab", "In-app browser"],
  ["dot", "Dot"], ["mcpapps", "MCP Apps"],
]);

// Only identify literal targets. Never evaluate the script or show its source,
// typed values, URL paths, credentials, query strings or local file paths.
export function targetOf(code: unknown): { label: string; app?: string } | undefined {
  if (typeof code !== "string") return;
  const call = code.match(/^\s*(?:(?:(?:var|let|const)\s+)?[\w$]+\s*=\s*)?\(?\s*await\s+(cua\.(?:getApp|getTab|getBrowser|createBrowserTab)|[\w$]+\.goto)\s*\(([^();]{0,512})\)/);
  if (!call) return;
  const [, method, args] = call;
  const literal = args.match(/^\s*(['"])([^'"\\\r\n]+)\1\s*(?=,|$)/u)?.[2];
  if (method === "cua.getApp") {
    if (literal && /^[\p{L}\p{N} ._()+-]{1,80}$/u.test(literal)) return { label: literal, app: literal };
    return;
  }

  const browserId = method === "cua.createBrowserTab" ? literal :
    args.match(/\{\s*(?:browser|id)\s*:\s*(['"])(\w+)\1\s*[,}]/)?.[2];
  const browser = browserId && browsers.get(browserId);
  const url = args.match(/(?:^\s*|,\s*|\{\s*url\s*:\s*)(['"])(https?:\/\/[^'"\\\s]+)\1\s*(?=[,}]|$)/i)?.[2];
  const host = url && URL.parse(url)?.hostname;
  const label = [browser, host].filter(Boolean).join(" · ");
  const app = browserId === "chrome" ? "com.google.Chrome" : browserId === "edge" ? "com.microsoft.edgemac" : undefined;
  if (label) return { label, app };
}

function actionOf(call: Call, seq: number): Action {
  const title = call.arguments?.title;
  return {
    id: call.id, seq,
    status: call.status,
    durationMs: call.durationMs,
    title: typeof title === "string" && title.trim() ? title.trim().slice(0, 240) : call.tool,
    target: targetOf(call.arguments?.code)?.label,
  };
}

// A completion marker closes a run of Computer Use calls. Do not borrow
// actions from another message, tool, turn or nested agent.
export async function readRun(
  events: Pick<Events, "list">,
  threadId: string,
  turnId: string,
  beforeSeq: number,
  signal: AbortSignal,
): Promise<RunEntry[]> {
  const actions: RunEntry[] = [];
  const limit = 8;
  while (true) {
    const page = await events.list({
      threadId, beforeSeq, order: "desc", types: ["item/completed"], limit, signal,
    });
    for (const row of page) {
      if (row.type !== "item/completed" || row.scope.kind !== "turn" || row.scope.turnId !== turnId) {
        return actions.reverse();
      }
      const { item } = row.data;
      if (item.parentToolCallId || item.type === "reasoning") continue;
      if (item.type !== "toolCall" || item.server !== "cua_repl") return actions.reverse();
      actions.push({ item, seq: row.seq, providerThreadId: row.data.providerThreadId, createdAt: row.createdAt });
    }
    if (page.length < limit) return actions.reverse();
    beforeSeq = page[page.length - 1].seq;
  }
}

export async function readActivity(...args: Parameters<typeof readRun>): Promise<Action[]> {
  return (await readRun(...args)).map(({ item, seq }) => actionOf(item, seq));
}

export function duration(ms: number): string {
  return ms < 1000 ? ms + " ms" : Number((ms / 1000).toFixed(1)) + "s";
}
