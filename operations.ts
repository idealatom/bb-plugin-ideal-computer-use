import { parse, type CallExpression, type AnyNode } from "acorn";
import { simple } from "acorn-walk";

const labels = new Map(Object.entries({
  getState: "Inspect apps and browsers", listApps: "List applications", listWindows: "List windows",
  getApp: "Select app", getBrowser: "Select browser", listBrowsers: "List browsers",
  createBrowserTab: "Open tab", getTab: "Select tab", listTabs: "List tabs",
  goto: "Navigate", back: "Back", forward: "Forward", reload: "Reload", close: "Close",
  getAXState: "Inspect interface", getScreenshot: "Take screenshot",
  getAXStateAndScreenshot: "Inspect interface and capture screenshot",
  click: "Click", dblclick: "Double-click", move: "Move pointer", hover: "Hover",
  pressKey: "Press key", press: "Press key", keypress: "Press key", drag: "Drag", scroll: "Scroll",
  selectText: "Select text", selectOption: "Select option", check: "Check", uncheck: "Uncheck",
  typeText: "Type text", type: "Type text", paste: "Paste", fill: "Fill field", setValue: "Set value",
  performSecondaryAction: "Secondary action", domSnapshot: "Inspect page",
  start_audio_recording: "Start audio capture", stop_audio_recording: "Stop audio capture",
}));

function value(node?: AnyNode): string | undefined {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
}

function property(node: AnyNode | undefined, key: string) {
  if (node?.type !== "ObjectExpression") return;
  for (const field of node.properties) {
    if (field.type === "Property" && !field.computed &&
        (field.key.type === "Identifier" ? field.key.name : value(field.key)) === key) return field.value;
  }
}

function method(call: CallExpression) {
  const expr = call.callee;
  return expr.type === "MemberExpression" && !expr.computed && expr.property.type === "Identifier"
    ? expr.property.name : "";
}

function target(call: CallExpression, name: string): string | undefined {
  const [first, second] = call.arguments;
  if (["pressKey", "press", "keypress"].includes(name)) {
    const key = value(second) ?? value(first);
    if (!key) return;
    const parts = key.split("+");
    const last = parts.pop()!;
    if (!parts.every((part) => /^(cmd|control|ctrl|alt|shift|meta|super|option)$/i.test(part))) return;
    const shortcut = parts.some((part) => /^(cmd|control|ctrl|meta|super)$/i.test(part)) && /^[a-z0-9]$/i.test(last);
    if (shortcut || /^(enter|return|tab|esc(?:ape)?|backspace|delete|space|home|end|(?:arrow)?(?:up|down|left|right)|f\d\d?)$/i.test(last)) return key;
    return;
  }
  if (name === "scroll" && /^[udlr]$/.test(value(second) ?? "")) return value(second);
  if (call.callee.type === "MemberExpression" && call.callee.object.type === "CallExpression") {
    const locator = call.callee.object;
    const [what, options] = locator.arguments;
    if (method(locator) === "getByRole") return value(property(options, "name")) ?? value(what);
    if (["getByLabel", "getByText", "getByPlaceholder"].includes(method(locator))) return value(what);
  }
  if (["click", "dblclick", "move", "scroll", "performSecondaryAction"].includes(name)) {
    if (first?.type === "Literal" && typeof first.value === "number") return "Element #" + first.value;
    const x = property(first, "x"), y = property(first, "y");
    if (x?.type === "Literal" && typeof x.value === "number" && y?.type === "Literal" && typeof y.value === "number") {
      return x.value + ", " + y.value;
    }
  }
}

// These are operations in the script, not a trace of which branches executed.
// Never run the script or display input values.
export function operations(code: unknown): string[] {
  if (typeof code !== "string" || code.length > 256000) return [];
  const steps: string[] = [];
  try {
    simple(parse(code, { ecmaVersion: "latest", sourceType: "module" }), {
      CallExpression(call) {
        const name = method(call);
        const label = labels.get(name);
        if (!label || steps.length >= 80) return;
        const detail = target(call, name);
        steps.push(detail ? label + " · " + detail.slice(0, 120) : label);
      },
    });
  } catch {
    return [];
  }
  return steps;
}
