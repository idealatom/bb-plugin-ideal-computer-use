A Codex thread can show a line like `::browser-complete{title="Checked available applications"}`. It reads like a browser update, even when the agent was looking at a desktop app. Which app did it check? Did the action succeed?

Ideal Computer Use turns that line into an expandable **Computer Use** row in the same thread.

## What you can inspect

- **At a glance**, see the number of calls, total time and errors. On macOS, app icons help identify the target.
- **Open the row** to see each call in order, with its status and duration.
- **Open a call** to check the actions in its script, time spent waiting for permission, and any recorded result or error. Click a screenshot to enlarge it.

## Requirements and privacy

Requires bb 0.52 or later and a Codex thread with the completion marker. This is a history view. It does not stream the screen.

Results and screenshots require a matching local Codex transcript on the thread host. They load when you expand a call and may contain private screen content. The plugin needs no extra account or external service.
