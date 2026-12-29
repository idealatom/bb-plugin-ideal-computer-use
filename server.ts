import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { experimental_PluginRpcRefusal } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { hostContract, rpcContract, type Details } from "./contract";
import { operations } from "./operations";
import { readRun } from "./activity";

type Event = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["events"]["list"]>>[number];

// Reviews have no call ID. Only attribute them within a single uninterrupted
// start/end interval. Permission endpoints share an interaction ID.
export function contextFor(rows: Event[], callId: string, sessionId: string) {
  let review: string | null = null;
  const ends = new Map<string, number>();
  const permissions: Details["permissions"] = [];
  for (const row of rows) {
    if (row.type === "item/started" || row.type === "item/completed") {
      if (row.type === "item/started" && row.data.item.id === callId) {
        return { started: row.createdAt, review, permissions: permissions.reverse() };
      }
      break;
    }
    if (row.type === "provider/unhandled" && row.data.rawType === "guardianWarning" &&
        row.data.providerThreadId === sessionId) {
      const data = z.object({ message: z.string() }).safeParse(row.data.rawEvent.params);
      if (data.success) {
        const match = /^Automatic approval review (approved|denied)(?: \(risk: ([\w-]+), authorization: [\w-]+\))?/i.exec(data.data.message);
        if (match) review = match[1] + (match[2] ? " · " + match[2] + " risk" : "");
      }
    }
    if (row.type === "system/interaction/lifecycle") {
      const entry = row.data.interaction;
      if (entry.payload.kind !== "provider-codex/mcp-elicitation") continue;
      if (entry.status === "resolved") ends.set(entry.id, row.createdAt);
      const end = ends.get(entry.id);
      if (entry.status === "pending" && end != null && end >= row.createdAt) {
        permissions.push({ title: entry.payload.title.slice(0, 160), waitMs: end - row.createdAt });
      }
    }
  }
  return { started: null, review: null, permissions: [] };
}

export default function plugin(bb: BbPluginApi) {
  const host = bb.hosts.experimental_client({ contract: hostContract });
  bb.rpc.register(rpcContract, {
    async icons({ threadId, turnId, beforeSeq }, ctx) {
      if (ctx.experimental_caller.kind !== "client") {
        throw new experimental_PluginRpcRefusal({ code: "forbidden", message: "Client requests only." });
      }
      const signal = ctx.experimental_signal;
      const thread = await bb.sdk.threads.get({ threadId, signal });
      if (thread.providerId !== "codex" || !thread.environmentId) return [];
      const run = await readRun(bb.sdk.threads.events, threadId, turnId, beforeSeq, signal);
      if (!run.length) return [];
      const { hostId } = await bb.sdk.environments.get({ environmentId: thread.environmentId, signal });
      return host.call("icons", run.map(({ item, seq, providerThreadId, createdAt }) => ({
        seq, sessionId: providerThreadId, tool: item.tool, args: item.arguments ?? {},
        finished: createdAt, durationMs: item.durationMs ?? null,
      })), { hostId, signal });
    },
    async details({ threadId, seq }, ctx) {
      if (ctx.experimental_caller.kind !== "client") {
        throw new experimental_PluginRpcRefusal({ code: "forbidden", message: "Client requests only." });
      }
      const signal = ctx.experimental_signal;
      const [thread, [row, ...preceding]] = await Promise.all([
        bb.sdk.threads.get({ threadId, signal }),
        bb.sdk.threads.events.list({
          threadId, beforeSeq: seq + 1, order: "desc", limit: 24, signal,
          types: ["item/completed", "item/started", "system/interaction/lifecycle", "provider/unhandled"],
        }),
      ]);
      if (thread.providerId !== "codex" || row?.seq !== seq || row.type !== "item/completed" ||
          row.data.item.type !== "toolCall" || row.data.item.server !== "cua_repl") {
        throw new experimental_PluginRpcRefusal({ code: "not_found", message: "Computer Use call not found." });
      }

      const { item, providerThreadId } = row.data;
      const info = {
        ...contextFor(preceding, item.id, providerThreadId),
        finished: row.createdAt,
        operations: operations(item.arguments?.code),
      };
      if (!thread.environmentId) return { ...info, result: { state: "unavailable" as const } };
      const { hostId } = await bb.sdk.environments.get({ environmentId: thread.environmentId, signal });
      const result = await host.call("inspect", {
        sessionId: providerThreadId, tool: item.tool, args: item.arguments ?? {},
        finished: row.createdAt, durationMs: item.durationMs ?? null,
      }, { hostId, signal });
      return { ...info, result };
    },
  });
}
