import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { promisify } from "node:util";
import { targetOf } from "./activity";
import type { AppIcon, IconRequests } from "./contract";
import { surfaceApps } from "./transcript";

const run = promisify(execFile);
type Icon = Pick<AppIcon, "name" | "src">;
const cache = new Map<string, Icon>();

// Pass only names and bundle IDs in argv. AppKit reads the application's
// icon without launching the application or inspecting its windows.
const readIcons = `ObjC.import("AppKit")
function run(names) {
  const ws = $.NSWorkspace.sharedWorkspace
  return JSON.stringify(names.map(function (name) {
    const path = ObjC.unwrap(name.indexOf(".") > 0
      ? ws.URLForApplicationWithBundleIdentifier(name).path
      : ws.fullPathForApplication(name))
    if (!path || !path.endsWith(".app")) return null
    const image = $.NSImage.alloc.initWithSize($.NSMakeSize(16,16))
    image.lockFocus
    ws.iconForFile(path).drawInRectFromRectOperationFraction(
      $.NSMakeRect(0,0,16,16), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1)
    image.unlockFocus
    const png = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation)
      .representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}))
    return {
      name: ObjC.unwrap($.NSFileManager.defaultManager.displayNameAtPath(path)).replace(/\\.app$/i, ""),
      src: "data:image/png;base64," + ObjC.unwrap(png.base64EncodedStringWithOptions(0))
    }
  }))
}`;

// listApps names a search, not a selected window. Label only a unique,
// explicitly named application in the visible title as a mention.
export function mentionedApp(title: string, files: string[]) {
  const words = (s: string) => " " + s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
  const text = words(title);
  const matches = files.filter((f) => f.endsWith(".app")).map((f) => f.slice(0, -4))
    .filter((name) => name.length > 1 && text.includes(words(name)));
  if (matches.length === 1) return matches[0];
}

export async function appIcons(requests: IconRequests, signal: AbortSignal): Promise<AppIcon[]> {
  if (process.platform !== "darwin") return [];
  const lookups: { seq: number; name: string; mention: boolean }[] = [];
  const indirect: IconRequests = [];
  let installed: string[] | undefined;
  for (const request of requests) {
    const { seq, args: { code, title } } = request;
    if (typeof code !== "string") continue;
    const app = targetOf(code)?.app;
    if (app) {
      lookups.push({ seq, name: app.replace(/\.app$/i, ""), mention: false });
    } else if (/\bawait\s+cua\.listApps\s*\(/.test(code) && typeof title === "string") {
      installed ??= await readdir("/Applications");
      const name = mentionedApp(title.slice(0, 240), installed);
      if (name) lookups.push({ seq, name, mention: true });
    } else {
      indirect.push(request);
    }
  }
  for (const [seq, name] of await surfaceApps(indirect, signal)) {
    if (name) lookups.push({ seq, name, mention: false });
  }

  const names = [...new Set(lookups.map((l) => l.name))].filter((name) =>
    !cache.has(name) && /^[\p{L}\p{N}][\p{L}\p{N} ._()+-]{0,149}$/u.test(name) && !/\.exe$/i.test(name));
  if (names.length) {
    const { stdout } = await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", readIcons, ...names],
      { signal, timeout: 5000 });
    const icons: (Icon | null)[] = JSON.parse(stdout);
    icons.forEach((icon, i) => {
      if (icon) cache.set(names[i], icon);
    });
  }

  const result = new Map<string, AppIcon>();
  for (const { seq, name, mention } of lookups) {
    const icon = cache.get(name);
    if (!icon) continue;
    const group = result.get(icon.src) ?? { ...icon, targets: [], mentions: [] };
    (mention ? group.mentions : group.targets).push(seq);
    result.set(icon.src, group);
  }
  return [...result.values()];
}
