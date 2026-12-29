import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { inspect, surfaceApps } from "./transcript";
import { mentionedApp } from "./icons";
import { targetOf } from "./activity";
import { operations } from "./operations";
import { rpcContract, type Match } from "./contract";

const sessionId = "00000000-0000-4000-8000-000000000001";
const args = { title: "Inspect", code: "await view.getScreenshot()" };
const request: Match = { sessionId, tool: "js", args, finished: 10100, durationMs: 100 };

function call(id: string, finished = 10000, input = args) {
  return { type: "event_msg", payload: {
    type: "item_completed", thread_id: sessionId, completed_at_ms: finished,
    item: {
      id, type: "McpToolCall", server: "cua_repl", tool: "js", arguments: input,
      duration: { secs: 0, nanos: 100123000 },
      result: { _meta: {
        "codex/toolSurface": { app: { appId: "dev.bb.desktop" } },
        "codex/nodeReplExecutionDurationMs": 64,
        "openai/computerUseObservedHosts": { hostnames: ["test.org", "https://ignored.com/?key=sensitive"] },
      } },
    },
  } };
}

function output(id: string, text: string) {
  return { type: "response_item", payload: { type: "function_call_output", call_id: id, output: [
    { type: "input_text", text: "Wall time: 0.119 seconds\nOutput:" },
    { type: "input_text", text: "## Computer Use\n\nControl native apps and browsers…" },
    { type: "input_text", text },
    { type: "input_image", image_url: "data:image/jpeg;base64,/9j/" },
    { type: "input_image", image_url: "https://untrusted.example/image" },
    { type: "input_image", image_url: "data:image/svg+xml;base64,AAAA" },
  ] } };
}

function transcript(records: unknown[], outside = false) {
  const root = mkdtempSync(join(tmpdir(), "cua-"));
  const path = join(root, outside ? "outside" : "sessions");
  mkdirSync(path);
  const file = join(path, "rollout-example-" + sessionId + ".jsonl");
  writeFileSync(file, [{ type: "session_meta", payload: { id: sessionId } }, ...records]
    .map((r) => JSON.stringify(r)).join("\n"));
  const db = new DatabaseSync(join(root, "state_5.sqlite"));
  db.exec("CREATE TABLE threads (id TEXT, rollout_path TEXT)");
  db.prepare("INSERT INTO threads VALUES(?, ?)").run(sessionId, file);
  db.close();
  return root;
}

function fixture(records: unknown[], outside = false) {
  return inspect(request, new AbortController().signal, transcript(records, outside));
}

test("matches app metadata in a batch without parsing outputs or borrowing an ambiguous target", async () => {
  const requests = [10100, 20100, 30100].map((finished, seq) => ({ ...request, finished, seq }));
  const root = transcript([call("a"), { type: "response_item", payload: {
    type: "function_call_output", call_id: "a", output: "malformed"
  } }, call("b", 20000), call("c", 20000)]);
  const apps = await surfaceApps(requests, new AbortController().signal, root);
  expect([...apps]).toEqual([[0, "dev.bb.desktop"], [1, null]]);
});

test("distinguishes direct targets and single search mentions without guessing from substrings", () => {
  expect(targetOf('await cua.getApp("bb")')?.app).toBe("bb");
  expect(targetOf('await cua.getApp("/Users/me/private.app")')).toBeUndefined();
  expect(targetOf('await cua.getBrowser({id:"chrome"})')?.app).toBe("com.google.Chrome");
  expect(targetOf('await cua.getTab(tab, {browser:"edge"})')?.app).toBe("com.microsoft.edgemac");
  const files = ["CrossOver.app", "Steam.app", "bb.app", "Misc"];
  expect(mentionedApp("Ищу приложения CrossOver", files)).toBe("CrossOver");
  expect(mentionedApp("Ищу Steam в CrossOver", files)).toBeUndefined();
  expect(mentionedApp("Inspect steamship", files)).toBeUndefined();
});

test("reads only the output belonging to the matched CUA call", async () => {
  const result = await fixture([
    call("old", 1000), output("old", "old"),
    call("a"), call("other", 10001, { ...args, code: "other" }),
    output("other", "unrelated"), output("a", "response"),
  ]);
  expect(result).toEqual({ state: "found", images: ["data:image/jpeg;base64,/9j/"], omittedImages: 2,
    app: "dev.bb.desktop", hosts: ["test.org"], executionMs: 64, text: "response" });
});

test("rejects ambiguous matches, mismatched output and out-of-tree files", async () => {
  expect((await fixture([call("a"), output("a","one"), call("b")])).state).toBe("ambiguous");
  expect((await fixture([call("a"), output("b","unrelated")])).state).toBe("unmatched");
  expect((await fixture([call("a"), output("a","hidden")], true)).state).toBe("unavailable");
  expect(rpcContract.details.input.safeParse({ threadId: "thread", seq: 20, sessionId }).success).toBe(false);
});

test("reports literal control names, keys and clicks but no filled or typed contents", () => {
  const steps = operations([
    'await page.getByRole("button", {name:"Inspect"}).click()',
    'await page.getByLabel("Search").fill("private")',
    'await app.click({ x: 20, y: 43 })',
    'await app.typeText("secret")',
    'await app.pressKey("Enter")',
    'await app.pressKey("cmd+c")',
    'await app.pressKey("k")',
    'await app.getScreenshot()',
  ].join(";"));
  expect(steps).toEqual(["Click · Inspect", "Fill field · Search", "Click · 20, 43",
    "Type text", "Press key · Enter", "Press key · cmd+c", "Press key", "Take screenshot"]);
  expect(operations('await nope("')).toEqual([]);
});
