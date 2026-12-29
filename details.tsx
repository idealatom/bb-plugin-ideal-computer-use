import { useEffect, useState } from "react";
import { experimental_ImageLightbox as ImageLightbox, useRpc } from "@get-bb/plugin-sdk/app";
import type { Details, rpcContract } from "./contract";
import { duration, type Action } from "./activity";

function Screenshots({ images, title }: { images: string[]; title: string }) {
  const [index, select] = useState<number | null>(null);
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      {images.map((src, i) => (
        <button key={i} type="button" aria-label={"Enlarge screenshot " + (i + 1)}
          className="max-w-full cursor-zoom-in overflow-hidden rounded-md border border-border hover:border-foreground/50"
          onClick={() => select(i)}>
          <img src={src} alt={"Screenshot " + (i + 1)} className="block max-h-36 max-w-full object-contain" />
        </button>
      ))}
      {index !== null && (
        <ImageLightbox
          title={title} imageAlt={title} imageSrc={images[index]} isOpen
          onClose={() => select(null)}
          hasMultipleImages={images.length > 1}
          previousDisabled={index === 0} nextDisabled={index === images.length - 1}
          navigationStatus={(index + 1) + " / " + images.length}
          onPrevious={() => select(Math.max(0, index - 1))}
          onNext={() => select(Math.min(images.length - 1, index + 1))}
        />
      )}
    </div>
  );
}

const time = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

const missing = {
  unavailable: "Codex transcript unavailable on this machine.",
  unmatched: "No matching Codex result for this call.",
  ambiguous: "Multiple matching calls. Result hidden.",
};

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
    </div>
  );
}

function Panel({ data, action }: { data: Details; action: Action }) {
  const { result } = data;
  const failed = action.status === "failed";
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-3 text-muted-foreground">
        <span className={failed ? "capitalize text-destructive" : "capitalize text-foreground"}>{action.status}</span>
        <span className="tabular-nums" title={new Date(data.finished).toLocaleString()}>
          {data.started !== null && time.format(data.started) + " – "}{time.format(data.finished)}
        </span>
        {result.state === "found" && result.executionMs !== null && <span>{duration(result.executionMs)} in JS</span>}
      </div>
      {result.state === "found" && result.app && <Fact label="App" value={result.app} />}
      {result.state === "found" && result.hosts.length > 0 && <Fact label="Observed hosts" value={result.hosts.join(", ")} />}
      {data.operations.length > 0 && <Fact label="In script" value={data.operations.join(" → ")} />}
      {data.review && <Fact label="Auto-review" value={data.review} />}
      {data.permissions.map((entry, i) => (
        <Fact key={i} label="Permission" value={entry.title + " · waited " + duration(entry.waitMs)} />
      ))}
      {result.state !== "found" ? (
        <div className="text-muted-foreground">{missing[result.state]}</div>
      ) : (
        <>
          {result.text && (
            <div className="pt-1">
              <div className={failed ? "text-destructive" : "text-muted-foreground"}>{failed ? "Error" : "Result"}</div>
              <div tabIndex={0} className="mt-1 max-h-56 select-text overflow-auto whitespace-pre-wrap rounded-md bg-background/70 p-2 font-mono text-xs leading-5 [overflow-wrap:anywhere]">
                {result.text}
              </div>
            </div>
          )}
          {result.images.length > 0 && <Screenshots images={result.images} title={action.title} />}
          {result.omittedImages > 0 && <div className="text-muted-foreground">Screenshots omitted due to format or size · {result.omittedImages}</div>}
          {!result.text && !result.images.length && !result.omittedImages && <div className="text-muted-foreground">No output recorded.</div>}
        </>
      )}
    </div>
  );
}

// Mount only for an open step. Closing it releases the result and all images.
export function CallDetails({ threadId, action }: { threadId: string; action: Action }) {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<Details | "error" | null>(null);
  useEffect(() => {
    let active = true;
    rpc.call("details", { threadId, seq: action.seq }).then(
      (value) => { if (active) setData(value); },
      () => { if (active) setData("error"); },
    );
    return () => { active = false; };
  }, [threadId, action.seq, rpc]);

  return (
    <div className="my-1 ml-5 min-w-0 rounded-md bg-muted/40 px-3 py-2 text-xs leading-5 text-foreground">
      {data === null ? <span role="status">Loading call…</span> :
       data === "error" ? <span role="alert">Could not load this call.</span> :
       <Panel data={data} action={action} />}
    </div>
  );
}
