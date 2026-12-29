import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const match = z.strictObject({
  sessionId: z.uuid(),
  tool: z.string(),
  args: z.record(z.string(), z.unknown()),
  finished: z.number(),
  durationMs: z.number().nullable(),
});

const evidence = z.strictObject({
  app: z.string().nullable(),
  hosts: z.array(z.string()),
  executionMs: z.number().nullable(),
  text: z.string(),
  images: z.array(z.string()),
  omittedImages: z.number(),
});

const result = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("found"), ...evidence.shape }),
  z.strictObject({ state: z.enum(["unavailable", "unmatched", "ambiguous"]) }),
]);

const icons = z.array(z.strictObject({
  name: z.string(),
  src: z.string().startsWith("data:image/png;base64,"),
  targets: z.array(z.int()),
  mentions: z.array(z.int()),
}));

const iconRequests = z.array(match.extend({ seq: z.int() }));

export const hostContract = defineRpcContract({
  inspect: { input: match, output: result },
  icons: { input: iconRequests, output: icons },
});

const details = z.strictObject({
  started: z.number().nullable(),
  finished: z.number(),
  operations: z.array(z.string()),
  review: z.string().nullable(),
  permissions: z.array(z.strictObject({ title: z.string(), waitMs: z.number() })),
  result,
});

export const rpcContract = defineRpcContract({
  icons: {
    input: z.strictObject({
      threadId: z.string().min(1), turnId: z.string().min(1), beforeSeq: z.int().positive(),
    }),
    output: icons,
  },
  details: {
    input: z.strictObject({ threadId: z.string().min(1), seq: z.int().positive() }),
    output: details,
  },
});

export type Match = z.infer<typeof match>;
export type IconRequests = z.infer<typeof iconRequests>;
export type AppIcon = z.infer<typeof icons>[number];
export type Result = z.infer<typeof result>;
export type Details = z.infer<typeof details>;
