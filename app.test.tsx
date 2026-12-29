// @vitest-environment jsdom
import { fireEvent, waitFor } from "@testing-library/react";
import type { PluginBrowserBbSdk, PluginMessageDirectiveProps } from "@get-bb/plugin-sdk/app";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { expect, test, vi } from "vitest";
import { readActivity } from "./activity";
import { rpcContract, type AppIcon, type Details } from "./contract";

const app = await loadPluginApp(() => import("./app"));
const marker: PluginMessageDirectiveProps = {
  attributes: { title: "Checked available applications" },
  source: '::browser-complete{title="Checked available applications"}',
  message: { id: "reply", turnId: "t", threadId: "thread", projectId: null },
  openWorkspaceFile: null,
};

type List = PluginBrowserBbSdk["threads"]["events"]["list"];
type Row = Extract<Awaited<ReturnType<List>>[number], { type: "item/completed" }>;
type Tool = Extract<Row["data"]["item"], { type: "toolCall" }>;

function row(seq: number, overrides: Partial<Tool> = {}): Row {
  return {
    id: "row" + seq, threadId: "thread", createdAt: 0, seq,
    scope: { kind: "turn", turnId: "t" }, type: "item/completed",
    data: {
      providerThreadId: "p",
      item: {
        type: "toolCall", id: "call" + seq, server: "cua_repl", tool: "js",
        arguments: { title: "Step " + seq }, status: "completed", durationMs: 3508,
        ...overrides,
      },
    },
  };
}

function mount(list: List,
  details: (input: { threadId: string; seq: number }) => Details = () => { throw Error("Unexpected details"); },
  icons: () => AppIcon[] = () => [],
) {
  return renderSlot<PluginMessageDirectiveProps, typeof rpcContract>(app.messageDirectives[0], marker, {
    experimental_rpcContract: rpcContract,
    rpc: { details, icons },
    conversationOutlines: { thread: { assistant: [{
      id: "reply", messageSeq: 11, preview: marker.source, role: "assistant",
      attachmentSummary: null, senderThreadId: null,
    }] } },
    sdk: { threads: { events: { list } } },
  });
}

test("renders only the completion directive and reveals the preceding calls in order", async () => {
  expect(app.messageDirectives.map((d) => d.id)).toEqual(["browser-complete"]);
  const reasoning = row(10);
  reasoning.data.item = { type: "reasoning", id: "r", content: [], summary: [] };
  const list = vi.fn<List>().mockResolvedValue([
    reasoning, row(9), row(8, {
      status: "failed", durationMs: 8957,
      arguments: { title: "Find game window", code: 'var app = await cua.getApp("Game.exe")' },
    }),
    row(7, { server: "other" }), row(6),
  ]);
  const slot = mount(list);
  try {
    const button = await slot.findByRole("button");
    expect(list).toHaveBeenCalledWith(expect.objectContaining({
      beforeSeq: 11, threadId: "thread", order: "desc", types: ["item/completed"],
    }));
    expect(button.textContent).toContain("2 calls · 12.5s");
    expect(button.textContent).toContain("1 error");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(slot.container.textContent).not.toContain("browser-complete");
    fireEvent.click(button);
    expect(slot.container.textContent).toMatch(/Find game window.*Game.exe.*Step 9/);
    expect(slot.container.textContent).not.toContain("Step 6");
    expect(slot.getByTitle("Failed")).toBeDefined();
    fireEvent.click(button);
    expect(slot.queryByRole("button", { name: /Step 9/ })).toBeNull();
    expect(slot.getByText("Step 9").closest("[inert]")).toBeTruthy();
    await waitFor(() => expect(slot.queryByText("Step 9")).toBeNull());
    expect(list).toHaveBeenCalledTimes(1);
  } finally {
    slot.lifecycle.unmount();
  }
});

test("renders app icons before expanding, distinguishes mentions and keeps the correct step and error", async () => {
  const icons = vi.fn(() => [
    { name: "bb", src: "data:image/png;base64,AAAA", targets: [9], mentions: [] },
    { name: "CrossOver", src: "data:image/png;base64,BBBB", targets: [], mentions: [10] },
  ]);
  const details = vi.fn<() => Details>();
  const slot = mount(async () => [row(10), row(9, { status: "failed" }), row(8)], details, icons);
  try {
    const button = await slot.findByRole("button");
    await slot.findByAltText("bb");
    expect(icons).toHaveBeenCalledWith({ threadId: "thread", turnId: "t", beforeSeq: 11 });
    expect(button.querySelectorAll("img")).toHaveLength(2);
    expect(button.querySelectorAll("img")[1].title).toBe("Mentioned in search · CrossOver");
    fireEvent.click(button);
    expect(slot.getByRole("button", { name: /Step 8/ }).querySelector("img")).toBeNull();
    const failed = slot.getByTitle("Failed").closest("button");
    expect(failed?.textContent).toContain("Step 9");
    expect(failed?.querySelector("img")?.alt).toBe("bb");
    expect(slot.getByRole("button", { name: /Step 10/ }).querySelector("img")?.title).toMatch(/search · CrossOver/);
    fireEvent.click(button);
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 225));
    expect(slot.getByRole("button", { name: /Step 10/ })).toBeDefined();
    expect(icons).toHaveBeenCalledTimes(1);
    expect(details).not.toHaveBeenCalled();
  } finally {
    slot.lifecycle.unmount();
  }
});

test("links a direct browser target without exposing a URL, script or result", async () => {
  const slot = mount(async () => [row(10, {
    arguments: {
      title: "Visit catalog",
      code: 'const tab = await cua.createBrowserTab("chrome", "https://user:secret@example.org/private?q=secret", {sessionName:"secret"})',
    },
    result: "secret",
  })]);
  try {
    fireEvent.click(await slot.findByRole("button"));
    expect(slot.getByText("Chrome · example.org")).toBeDefined();
    expect(slot.container.innerHTML).not.toMatch(/secret|private|createBrowserTab/);
  } finally {
    slot.lifecycle.unmount();
  }
});

test("does not attribute other script arguments to a tab", async () => {
  const [action] = await readActivity({
    list: async () => [row(10, {
      arguments: { code: 'await cua.getTab(tabId); log("text", "https://unrelated.example")' },
    })],
  }, "thread", "t", 11, new AbortController().signal);
  expect(action.target).toBeUndefined();
});

test("stops at another reply and excludes nested actions and other turns", async () => {
  const otherTurn = row(6);
  otherTurn.scope = { kind: "turn", turnId: "old" };
  const reply = row(7);
  reply.data.item = { type: "agentMessage", id: "previous", text: marker.source };
  for (const boundary of [reply, otherTurn]) {
    const actions = await readActivity({
      list: async () => [row(9), row(8, { parentToolCallId: "nested" }), boundary, row(5)],
    }, "thread", "t", 11, new AbortController().signal);
    expect(actions.map((a) => a.id)).toEqual(["call9"]);
  }
});

test("pages backwards and preserves order in a long session", async () => {
  const list = vi.fn<List>().mockResolvedValueOnce(Array.from({length: 8}, (_, i) => row(10 - i)))
    .mockResolvedValueOnce([row(2)]);
  const result = await readActivity({ list }, "thread", "t", 11, new AbortController().signal);
  expect(list.mock.calls[1][0].beforeSeq).toBe(3);
  expect(result.map((a) => a.id)).toEqual(Array.from({ length: 9 }, (_, i) => "call" + (i + 2)));
});

test("a missing run leaves a plain summary without a fake success or an empty toggle", async () => {
  const list = vi.fn<List>().mockResolvedValue([]);
  const slot = mount(list);
  try {
    await slot.findByText("Checked available applications");
    expect(slot.queryByRole("button")).toBeNull();
    expect(slot.container.textContent).not.toContain("0 calls");
  } finally {
    slot.lifecycle.unmount();
  }
});

test("a read error is visible and the raw marker stays hidden", async () => {
  const slot = mount(async () => { throw new Error("private detail"); });
  try {
    await slot.findByText("Details unavailable");
    expect(slot.container.textContent).not.toMatch(/private detail|browser-complete/);
  } finally {
    slot.lifecycle.unmount();
  }
});

test("individual calls load on demand, open the lightbox and close independently", async () => {
  const src = "data:image/png;base64,AAAA";
  const details = vi.fn(({ seq }: { threadId: string; seq: number }): Details => ({
    started: 1000, finished: 1300, review: "approved · low risk",
    operations: ["Click · Inspect", "Take screenshot"],
    permissions: [{ title: "Allow access?", waitMs: 65516 }],
    result: { state: "found", app: "dev.test", hosts: ["example.org"], executionMs: 84,
      text: seq === 9 ? "Invalid app" : "<b>Page text</b>", images: seq === 10 ? [src] : [], omittedImages: 0 },
  }));
  const slot = mount(async () => [row(10), row(9, { status: "failed" })], details);
  try {
    fireEvent.click(await slot.findByRole("button"));
    expect(details).not.toHaveBeenCalled();
    const step = slot.getByRole("button", { name: /Step 10/ });
    fireEvent.click(step);
    expect(await slot.findByText("Click · Inspect → Take screenshot")).toBeDefined();
    expect(details).toHaveBeenCalledWith({ threadId: "thread", seq: 10 });
    expect(slot.getByText("Allow access? · waited 65.5s")).toBeDefined();
    expect(slot.getByText("<b>Page text</b>")).toBeDefined();
    expect(slot.getByText("approved · low risk")).toBeDefined();
    fireEvent.click(slot.getByRole("button", { name: "Enlarge screenshot 1" }));
    expect(slot.getByAltText("Step 10").getAttribute("src")).toBe(src);
    fireEvent.click(slot.getByRole("button", { name: /Step 9/ }));
    await slot.findByText("Invalid app");
    expect(details).toHaveBeenCalledTimes(2);
    expect(slot.getByText("Error")).toBeDefined();
    fireEvent.click(step);
    expect(slot.queryByRole("img")).toBeNull();
    await waitFor(() => expect(slot.container.querySelector("img")).toBeNull());
    expect(slot.getByText("Invalid app")).toBeDefined();
  } finally {
    slot.lifecycle.unmount();
  }
});
