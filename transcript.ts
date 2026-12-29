import { createReadStream, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { IconRequests, Match, Result } from "./contract";

const completed = z.object({
  thread_id: z.string(),
  completed_at_ms: z.number(),
  item: z.object({
    type: z.literal("McpToolCall"),
    server: z.literal("cua_repl"),
    id: z.string().min(1),
    tool: z.string(),
    duration: z.object({ secs: z.number(), nanos: z.number() }),
    arguments: z.record(z.string(), z.unknown()),
    result: z.object({ _meta: z.record(z.string(), z.unknown()).optional() }).nullish(),
  }),
});

const output = z.array(z.object({
  type: z.string(), text: z.string().optional(), image_url: z.string().optional(),
}));

// Only a host-side lookup of the BB event's provider session can select a file.
function sessionFile(root: string, sessionId: string): string {
  const db = new DatabaseSync(join(root, "state_5.sqlite"), { readOnly: true });
  try {
    const path = db.prepare("SELECT rollout_path FROM threads WHERE id = ?").get(sessionId)?.rollout_path;
    if (typeof path !== "string") throw new Error("No indexed session");
    const file = realpathSync(path);
    const home = realpathSync(root);
    if (!["sessions", "archived_sessions"].some((dir) => file.startsWith(join(home, dir) + sep)) ||
        !basename(file).endsWith("-" + sessionId + ".jsonl")) {
      throw new Error("Unexpected session path");
    }
    return file;
  } finally {
    db.close();
  }
}

function appId(meta: Record<string, unknown>): string | null {
  const surface = z.object({ app: z.object({ appId: z.string() }) }).safeParse(meta["codex/toolSurface"]);
  return surface.success ? surface.data.app.appId.slice(0, 150) : null;
}

function evidence(meta: Record<string, unknown>, parts: z.infer<typeof output>): Result {
  const observed = z.object({ hostnames: z.array(z.string()) }).safeParse(meta["openai/computerUseObservedHosts"]);
  const ms = meta["codex/nodeReplExecutionDurationMs"];
  const images: string[] = [];
  const text: string[] = [];
  let budget = 6 * 1024 * 1024;
  let omittedImages = 0;
  for (const part of parts) {
    if (part.type === "input_image") {
      const src = part.image_url;
      if (!src || src.length > budget || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/i.test(src)) {
        omittedImages++;
        continue;
      }
      budget -= src.length;
      images.push(src);
    }
    if (part.type !== "input_text" || !part.text) continue;
    // Codex prepends the runtime header and sometimes a copy of the CUA manual.
    if (/^Wall time: [\d.]+ seconds\nOutput:\s*$/.test(part.text) ||
        part.text.startsWith("## Computer Use\n\nControl native apps and browsers")) continue;
    text.push(part.text);
  }
  const body = text.join("\n").trim();
  return {
    state: "found",
    app: appId(meta),
    hosts: observed.success ? observed.data.hostnames.filter((name) => /^[\w.-]{1,253}$/.test(name)).slice(0, 25) : [],
    executionMs: typeof ms === "number" && Number.isFinite(ms) ? ms : null,
    text: body.length > 120000 ? body.slice(0, 120000) + "\n… [output truncated]" : body,
    images, omittedImages,
  };
}

type Completion = z.infer<typeof completed>;

function matches({ item, thread_id, completed_at_ms }: Completion, request: Match) {
  const ms = item.duration.secs * 1000 + Math.floor(item.duration.nanos / 1e6);
  return thread_id === request.sessionId && item.tool === request.tool &&
    (request.durationMs === null || ms === request.durationMs) &&
    Math.abs(completed_at_ms - request.finished) <= 2000 && isDeepStrictEqual(item.arguments, request.args);
}

const codexRoot = process.env.CODEX_HOME || join(homedir(), ".codex");

// The summary only asks for completion metadata. Parse an output record
// exclusively when the expanded call has already supplied its exact Codex ID.
async function* records(sessionId: string, root: string, signal: AbortSignal, outputId?: () => string | undefined) {
  const input = createReadStream(sessionFile(root, sessionId), { signal });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let first = true;
  try {
    for await (const line of lines) {
      if (first) {
        first = false;
        const header = JSON.parse(line);
        if (header.type !== "session_meta" || header.payload?.id !== sessionId) return;
        continue;
      }
      const id = outputId?.();
      const candidate = line.includes('"McpToolCall"') && line.includes('"cua_repl"');
      if (!candidate && !(id && line.includes('"function_call_output"') && line.includes(id))) continue;
      const { type, payload } = JSON.parse(line);
      if (type === "event_msg" && payload?.type === "item_completed") {
        const parsed = completed.safeParse(payload);
        if (parsed.success && parsed.data.thread_id === sessionId) yield { call: parsed.data };
      } else if (id && type === "response_item" && payload?.type === "function_call_output" && payload.call_id === id) {
        yield { parts: output.parse(payload.output) };
      }
    }
  } finally {
    input.destroy();
  }
}

export async function surfaceApps(requests: IconRequests, signal: AbortSignal, root = codexRoot) {
  const apps = new Map<number, string | null>();
  for (const sessionId of new Set(requests.map((r) => r.sessionId))) {
    try {
      for await (const { call } of records(sessionId, root, signal)) {
        if (!call) continue;
        for (const request of requests) {
          if (!matches(call, request)) continue;
          // A second match invalidates the association, even if one lacks an app.
          apps.set(request.seq, apps.has(request.seq) ? null : appId(call.item.result?._meta ?? {}));
        }
      }
    } catch (err) {
      if (signal.aborted) throw err;
      for (const request of requests) if (request.sessionId === sessionId) apps.delete(request.seq);
    }
  }
  return apps;
}

// BB remaps call IDs. Never select a "nearest" call or another file.
export async function inspect(request: Match, signal: AbortSignal, root = codexRoot): Promise<Result> {
  try {
    let match: Completion["item"] | undefined;
    let found: Result | undefined;
    for await (const { call, parts } of records(request.sessionId, root, signal, () => match?.id)) {
      if (call && matches(call, request)) {
        if (match) return { state: "ambiguous" };
        match = call.item;
      } else if (parts && match) {
        if (found) return { state: "ambiguous" };
        found = evidence(match.result?._meta ?? {}, parts);
      }
    }
    return found ?? { state: "unmatched" };
  } catch (err) {
    if (signal.aborted) throw err;
    return { state: "unavailable" };
  }
}
