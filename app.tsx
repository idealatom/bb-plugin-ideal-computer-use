import { useEffect, useState, type ReactNode } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_useConversationOutline as useOutline,
  useRpc,
  useSdk,
  type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import { duration, readActivity, type Action } from "./activity";
import type { AppIcon, rpcContract } from "./contract";
import { CallDetails } from "./details";

const indicators = {
  completed: ["Check", "Completed"],
  failed: ["CircleX", "Failed"],
  interrupted: ["Pause", "Interrupted"],
  pending: ["Clock", "Pending"],
} as const;

const row = "inline-flex max-w-full items-center gap-1 overflow-hidden py-0.5 text-left text-sm";

// Match BB's timeline toggle and keep the contents alive for the closing
// transition only. A closed call must release its output and screenshots.
function Disclosure({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (open || !mounted) return;
    const timer = window.setTimeout(() => setMounted(false), 200);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);
  return (
    <div className="min-w-0">
      <button type="button" aria-expanded={open}
        onClick={() => { setMounted(true); setOpen(!open); }}
        className={row + " group/toggle cursor-pointer transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-ring " +
          (open ? "text-foreground" : "text-muted-foreground")}>
        {summary}
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor"
          strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5"
          className={"pointer-events-none size-3 shrink-0 origin-center text-subtle-foreground/60 transition-[opacity,rotate] duration-200 ease-out motion-reduce:transition-none " +
            (open ? "rotate-90" : "opacity-0 group-hover/toggle:opacity-100 group-focus-visible/toggle:opacity-100 [@media(hover:none)]:opacity-100")}>
          <path d="M6 4l4 4-4 4" />
        </svg>
      </button>
      <div aria-hidden={!open} inert={!open}
        className={"grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none " +
          (open ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0")}>
        <div className="min-h-0 overflow-hidden">
          <div className={"transition-[translate,opacity] duration-200 ease-out motion-reduce:transition-none " +
            (open ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0")}>
            {mounted && children}
          </div>
        </div>
      </div>
    </div>
  );
}

function AppBadge({ icon, seq }: { icon: AppIcon; seq?: number }) {
  const direct = seq == null ? icon.targets.length > 0 : icon.targets.includes(seq);
  const label = direct ? icon.name : "Mentioned in search · " + icon.name;
  return <img src={icon.src} title={label} alt={label} draggable={false} className="size-4 shrink-0 object-contain" />;
}

function Step({ action, threadId, app }: { action: Action; threadId: string; app?: AppIcon }) {
  const [icon, label] = indicators[action.status];
  const status = (
    <span title={label} className={action.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
      <Icon name={icon} aria-label={label} className="size-4 shrink-0" />
    </span>
  );
  return (
    <Disclosure summary={
      <span className="inline-flex min-w-0 items-center gap-1.5">
        {app ? <AppBadge icon={app} seq={action.seq} /> : status}
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {action.title}
          {action.target && <span className="ml-1.5 text-muted-foreground">{action.target}</span>}
        </span>
        {app && action.status !== "completed" && status}
        {action.durationMs != null && (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{duration(action.durationMs)}</span>
        )}
      </span>
    }>
      <CallDetails threadId={threadId} action={action} />
    </Disclosure>
  );
}

function Activity({ title, threadId, turnId, seq }: {
  title: string;
  threadId: string;
  turnId: string | null;
  seq?: number;
}) {
  const sdk = useSdk();
  const rpc = useRpc<typeof rpcContract>();
  const [actions, setActions] = useState<Action[] | null>(null);
  const [icons, setIcons] = useState<AppIcon[]>([]);
  const [failed, setFailed] = useState(false);
  const [iconError, setIconError] = useState(false);

  useEffect(() => {
    if (!turnId || !seq) return;
    const controller = new AbortController();
    const { signal } = controller;
    readActivity(sdk.threads.events, threadId, turnId, seq, signal).then(
      (result) => {
        if (signal.aborted) return;
        setActions(result);
        if (!result.length) return;
        rpc.call("icons", { threadId, turnId, beforeSeq: seq }).then(
          (value) => { if (!signal.aborted) setIcons(value); },
          () => { if (!signal.aborted) setIconError(true); },
        );
      },
      () => { if (!signal.aborted) setFailed(true); },
    );
    return () => controller.abort();
  }, [sdk, rpc, threadId, turnId, seq]);

  const count = actions?.length ?? 0;
  const errors = actions?.filter((a) => a.status === "failed").length ?? 0;
  const elapsed = actions?.reduce<number | null>((sum, a) =>
    sum == null || a.durationMs == null ? null : sum + a.durationMs, 0);
  const summary = (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5">
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        {icons.length ? icons.map((icon) => <AppBadge key={icon.name} icon={icon} />) :
          <span title={iconError ? "Application icons unavailable" : undefined}>
            <Icon name="Laptop" aria-hidden className="size-4 shrink-0" />
          </span>}
        <span className="shrink-0">Computer Use</span>
        {title && <span aria-hidden>·</span>}
        <span className="truncate group-aria-expanded/toggle:whitespace-normal [overflow-wrap:anywhere]" title={title}>{title}</span>
      </span>
      {count > 0 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {count} {count === 1 ? "call" : "calls"}{elapsed != null && " · " + duration(elapsed)}
      </span>}
      {errors > 0 && <span className="shrink-0 text-xs text-destructive">
        {errors} {errors === 1 ? "error" : "errors"}
      </span>}
      {failed && <span className="text-xs">Details unavailable</span>}
    </span>
  );

  return (
    <div className="min-w-0 max-w-full text-muted-foreground">
      {actions?.length ? (
        <Disclosure summary={summary}>
          <div className="pb-1 pl-5 pt-0.5">
            {actions.map((action) => <Step key={action.seq} action={action} threadId={threadId}
              app={icons.find((i) => i.targets.includes(action.seq) || i.mentions.includes(action.seq))} />)}
          </div>
        </Disclosure>
      ) : <div className={row}>{summary}</div>}
    </div>
  );
}

function ComputerUse({ attributes, message }: PluginMessageDirectiveProps) {
  const { id, threadId, turnId } = message;
  const outline = useOutline(threadId, "assistant");
  const seq = outline.items.find((entry) => entry.id === id)?.messageSeq;
  return <Activity key={id} title={attributes.title?.trim().slice(0, 240) ?? ""}
    threadId={threadId} turnId={turnId} seq={seq} />;
}

export default definePluginApp((app) => {
  app.slots.messageDirective({ id: "browser-complete", component: ComputerUse });
});
