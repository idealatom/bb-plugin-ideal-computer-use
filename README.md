# Ideal Computer Use

**See what Codex did on your computer, right in the [bb](https://getbb.app) thread.**

After a Computer Use session, bb can show a raw line like this.

```text
::browser-complete{title="Checked desktop and browser access"}
```

That line hides an important detail. In this example, Codex found the bb desktop app running, but it couldn't connect to the browser. Ideal Computer Use turns the line into an expandable history so you can see which step failed and read the error.

![Computer Use in bb with three calls. The browser check failed because the browser access host was unavailable. The desktop check confirmed that bb was running.](screenshots/overview.png)

## Read a session

1. **Scan the row.** See the call count, total time and errors. On macOS, hover over an app icon to see its name. A “Mentioned in search” tooltip means the agent looked for that app in a list.
2. **Click the row** to see each call in order. Click any call to inspect the target, timing, script operations, permission requests, automatic review and recorded output. You can keep several calls open to compare them.
3. **Click a screenshot** to enlarge it in bb’s image viewer and step through the other images from that call.

The total adds up call durations, including permission waits. **In script** shows operations found in the code, including conditional branches that might not have run. **Observed hosts** can include domains visible on screen.

## Install

In bb’s Marketplace, search for **Ideal Computer Use**. Enable it and open a Codex thread with a `browser-complete` marker. Existing messages work too. Requires bb 0.52 or later.

## What the plugin can see

- The row covers consecutive Codex Computer Use calls (`cua_repl`) immediately before the marker in the same turn. It shows recorded activity and does not stream or control the screen.
- On macOS, the thread host uses AppKit to read installed app icons without launching apps. For indirect calls, it reads local Codex completion metadata to identify the app.
- Results and screenshots load only when you expand a call. The host opens the local Codex index (`$CODEX_HOME/state_5.sqlite`, usually under `~/.codex`) and checks the indexed transcript. A match must be unique for the session, tool, arguments, duration when available and completion time within two seconds. Missing or ambiguous results are labelled.
- Output may contain private screen content. The host sends it through bb to the requesting client. The plugin makes no separate copies, uses no external service and requires no extra account. It leaves the original thread untouched.
- Each call can display up to 120,000 characters of text and 6 MiB of encoded PNG, JPEG or WebP images. The card flags truncated text and omitted images.

## Local development

From the plugin directory, run the following commands.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
bb plugin build
bb plugin install .
```

After editing, rebuild and run `bb plugin reload ideal-computer-use`. To restore the original message display, run `bb plugin disable ideal-computer-use`.

## License

[MIT](LICENSE)
