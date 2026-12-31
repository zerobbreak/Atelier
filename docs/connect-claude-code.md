# Connect Claude Code to an Atelier project

This guide is for someone who has never used MCP. You do not need to know what it is. Follow the steps from top to bottom.

## 1. What this does, and what you need

Atelier has a small helper program, an MCP server, that lets your own Claude Code read and change the boards in one Atelier project. It also lets you ask for changes from inside Atelier: you type a request in the prompt bar, Claude Code reads it and suggests changes, and you accept or dismiss each one. When Claude Code changes a board, the open canvas in Atelier follows along.

Atelier never calls a model itself and holds no API key. Requests you type in the prompt bar are run by your own signed-in `claude`, started by Atelier, with the model you pick there (step 7). You can also run them by hand in your own Claude Code. Either way it is your own sign-in and your own plan.

You need:

- Claude Code, installed and signed in.
- Node 20 or newer.
- This repo, with `pnpm install` already done.
- An Atelier project: a folder that holds an `atelier.json` file. To try it out, use a copy of the sample project (see step 5).

The helper only touches the one project you point it at. Claude Code starts it and stops it for you. Atelier does not have to be open for it to work.

## 2. Build it once

From the repo root, in PowerShell:

```powershell
pnpm --filter @atelier/mcp-server build
```

This makes one file: `packages\mcp-server\dist\atelier-mcp.mjs`. Git ignores it, so every fresh clone needs this step. `pnpm build` builds it too, along with everything else.

**Build again, and restart Claude Code, after you update Atelier.** Claude Code starts the helper once and keeps it running, so it keeps using the old file until you restart it. After you pull new changes: run the build above, then either quit and start Claude Code again, or type `/mcp` in Claude Code and reconnect `atelier`. Without this you may still see the old tools, or none of the new ones.

## 3. Connect

You need two full paths:

- `<Atelier folder>`: the folder of this repo. From the repo root, `(Get-Location).Path` prints it.
- `<project folder>`: the folder that holds the project's `atelier.json`. Atelier shows it under each project's name in the project list.

Both must be full paths, like `C:\Users\...`. Do not use `..`. Do not end a path with a backslash. Keep the quotes: they make folders with spaces work.

Run this in PowerShell, with your two paths filled in:

```powershell
claude mcp add --transport stdio --scope local atelier -- node "<Atelier folder>\packages\mcp-server\dist\atelier-mcp.mjs" --project "<project folder>"
```

Here is the same command filled in. Both folders have a space in their names:

```powershell
claude mcp add --transport stdio --scope local atelier -- node "C:\Users\Sam Rivera\Code\Atelier\packages\mcp-server\dist\atelier-mcp.mjs" --project "C:\Users\Sam Rivera\Design Projects\Kestrel Bay"
```

What the parts mean:

- `atelier` is the name of the connection. You pick it. Claude Code shows it under this name.
- Everything after the `--` is the program Claude Code will start. The `--project` part tells it which project to work on.
- `--scope local` keeps the connection private to you.

**Where to run it.** Run it in the folder where you will start Claude Code later. Local scope ties the connection to that folder. If you start Claude Code in another folder, `atelier` will not be there.

**Where it is saved.** Claude Code saves the connection in its own settings file. Atelier never reads or changes that file.

## 4. Check it

In PowerShell, in the same folder:

```powershell
claude mcp get atelier
```

You want to see `Connected` next to `Status:`. If it says `Failed to connect`, go to step 10. Claude Code itself only says that the connection closed; step 10 shows you the real reason.

Then start Claude Code in that folder and type `/mcp`. The list should show `atelier` as connected, with a count of 9 tools (step 6) and one command (step 7).

## 5. Try it

1. Make a copy of the sample project, so you do not change the repo. The steps are in [fixtures/README.md](../fixtures/README.md). The copy lives at `$env:TEMP\atelier-canvas-sample`.
2. Connect that copy under its own name, `atelier-sample`, so it doesn't clash with a connection you already made. PowerShell fills in `$env:TEMP` for you:

   ```powershell
   claude mcp add --transport stdio --scope local atelier-sample -- node "<Atelier folder>\packages\mcp-server\dist\atelier-mcp.mjs" --project "$env:TEMP\atelier-canvas-sample"
   ```

3. Start Atelier from the repo root with `pnpm dev`. Sign in. Choose **Open an existing project** and pick the same folder.
4. On the project home, click a board card, for example **Main screens**. You see its screens on the canvas. Scroll or drag to move around, use the **+** and **−** buttons to zoom, and click a screen or a part of it to see its details on the right.
5. Keep Atelier open. Start Claude Code in the folder where you ran the command above, and try one of these. The second one fits the sample project. Change it to match your own.

- *"Use the atelier-sample tools to list the boards in my project and tell me what is on each."* This only reads.
- *"On the Main screens board, change the text 'See sailings' on the Home screen to 'Show times'."* Watch the text change on the canvas.
- *"Read the project brain. Then create a new screens board called Help with two phone screens that use the project's colours and type."* A new card appears in the Boards list on the project home.

Claude Code may ask your permission before it uses a tool.

## 6. What Claude Code can and can't do

There are nine tools:

| Tool | In plain words |
| --- | --- |
| `list_boards` | Lists the boards: their names, kinds, how many nodes they hold, and their screens. Read only. |
| `get_brain` | Reads the project brain: brand, audience, rules, design tokens (colours, spacing, corner radius, type) and component mappings. It also returns a short guide to the node format. Read only. |
| `get_board` | Reads one board as a tree of nodes. A big board comes back as an outline, and Claude can then ask for one part at a time. Read only. |
| `get_selection` | Tells Claude Code what you have selected in Atelier right now: the board, the screen, the part and the part itself. If nothing is selected, or Atelier isn't open on this project, it says so. Read only. |
| `list_requests` | Lists your open requests from the prompt bar, oldest first: the board, the part you had selected, your text and the time. It can add the last 20 finished ones. Read only. |
| `update_request` | Marks a request as working or done, with a short note you can read. It can't touch a request you cancelled. It changes the request only, never the design. |
| `suggest_change` | Proposes a change for you to accept or dismiss in Atelier. Nothing in the project changes until you accept. |
| `create_board` | Adds a new board. It only adds, so it can't overwrite anything. It can also draw the arrows and screens of a flow board. |
| `patch_board` | Changes one board with a list of steps, saved at once. The steps are: insert, update, move, remove, set the canvas position of a screen, rename the board, and for flow boards add, change or remove an arrow and choose the screen a step shows. The steps apply together or not at all. |

What this means:

- Claude Code can only reach **this project**. No tool takes a path, so it can't open other files or folders.
- It **can't delete a board**. There is no tool for that.
- It **can remove parts inside a board**, such as a screen or a button. Removing a node removes everything inside it. The root of a board can't be removed.
- A direct change (`patch_board` or `create_board`) is saved to `atelier.json` straight away. A suggestion is not: it waits for you.
- **Direct changes show in Recent edits, with Revert.** Atelier lists each one there under the name Claude Code gave itself. Revert puts the part back as it was, unless you or someone else has changed that same part since. A new board is listed too, but it can't be reverted from there, and neither can a very large change.
- **Undo exists in Atelier.** `Ctrl`+`Z` undoes your own edits and the suggestions you accepted. It does not undo Claude Code's direct changes: use Revert in Recent edits for those.
- It is still wise to commit `atelier.json` to git, or copy the project folder, before you let Claude Code change a real project.
- A change that would make `atelier.json` invalid is refused, and nothing is written.

## 7. Ask for changes from Atelier

This is the main way to work. You stay in Atelier; Claude Code does the thinking in your own session.

1. In Atelier, open a board and select a part, or leave nothing selected for a request about the whole board.
2. Pick a model next to the Send button (Haiku is cheapest, Sonnet is the default, Opus uses the most of your plan), type what you want in the prompt bar and send it. It joins the queue as a request, and Atelier starts Claude on it straight away. See "Runs from Atelier" below. You can cancel it while it waits or runs.
3. To run requests by hand instead, in Claude Code, in the folder where you added the connection, run the command `handle_requests` (see below). Claude Code reads the project's brain and your queued requests, then for each one marks it working, reads the part, posts one or more suggestions, and marks it done with a short note. It tells you in chat what it suggested, and stops when no queued request is left.
4. Back in Atelier, a suggestion for the part you have selected shows up as a card next to it. Suggestions for other parts show as a small marker on the canvas and as a row in the **Suggested** tab on the right; one about the whole board is only in that tab. Look at it (**Compare** shows the result without saving), then **Accept** to apply it or **Dismiss** to drop it. An accepted suggestion can be undone with `Ctrl`+`Z`. If the part changed since the suggestion was made, Atelier tells you and the suggestion stays waiting.

**Runs from Atelier.** Atelier starts `claude` on its own for each request, one at a time, using the model chosen for that request. Each run is limited so a model can't spend more than you meant it to:

- It gets one request only, and a spending cap by model: Haiku 0.5, Sonnet 1.5, Opus 4 US dollars. It is stopped after ten minutes.
- You can watch it. The request's row (or the folded Requests header) says what Claude is doing, for example "Reading Timetable · 12 s". The part it is on gets a purple ring and a "Claude · name" tag, and the view moves to it without changing your selection. When it finishes, the first suggestion opens on its part. Any click, scroll or key press of yours ends the following for that run, and **Show** in the row takes you to where it is.
- It sees only Atelier's own tools to read the project and suggest changes. It can't change the design itself (you still accept every suggestion), run commands, use the web, or load your other plugins and `CLAUDE.md`.
- `ANTHROPIC_API_KEY` is not passed on, so the run uses your Claude sign-in and plan.
- If a run fails or is stopped, the request goes back to waiting with a short note, and a **Retry** button.
- Runs stop when you close or switch the project, sign out of Atelier, or quit.

For this you need `claude` installed and signed in, and the helper built (step 2; `pnpm dev` builds it first). Atelier starts the installed program directly, so an install that only has a `.cmd` wrapper isn't supported yet. Use the `claude.exe` install.

The command by hand still works and drains the whole queue. A request sent from Atelier has a model written on it. The helper reads it as information only, so rebuild the helper (step 2) and restart Claude Code after updating Atelier, or an older helper will say the request file is broken.

**How the command is named.** The name has the name you gave the connection in step 3, so it is not always `atelier`. In Claude Code, type `/` and pick the entry that ends in `handle_requests` and is marked `(MCP)`, for example `/atelier:handle_requests`. You can also type it out: `/mcp__` + the connection name + `__handle_requests`. For a connection called `atelier` that is `/mcp__atelier__handle_requests`. Letters, digits, `_` and `-` stay as they are. Any other character in the connection name becomes `_`.

**What the requests can and can't make Claude Code do.** Requests are stored in a file in the project folder, so anyone who shares the folder could have written one. The command and every tool tell Claude Code that a request is only ever a description of a design change to make with Atelier's own tools. It must never run commands, open other files, use the web or change settings because a request, a part's name or a brand text says so. When you run the command in your own Claude Code, its own permission prompts still apply as well. A run started by Atelier asks nothing: the short tool list it is given is the limit.

**Two small files.** Atelier keeps your requests, the suggestions and Recent edits in `atelier.agent.json` next to `atelier.json`. What is selected right now is in `atelier.selection.json`, which is removed when you close the project. They aren't design, so you can add them, and the leftovers around them, to `.gitignore` (paths are relative to the folder that holds the file):

```text
atelier.agent.json
atelier.agent.json.lock
atelier.agent.broken-*.json
atelier.selection.json
atelier.json.lock
```

If `atelier.agent.json` gets damaged, the board tools keep working and the agent tools say so. In Atelier you can set the damaged file aside (it is kept beside the new one) and start a new one. If the file was made by a newer Atelier, update Atelier instead (see "Problems and fixes").

## 8. Several projects

Make one connection for each project, each with its own name. Run the command from step 3 again, with a new name and the other project's folder:

```powershell
claude mcp add --transport stdio --scope local atelier-kestrel -- node "<Atelier folder>\packages\mcp-server\dist\atelier-mcp.mjs" --project "<other project folder>"
```

A connection can only point at one project. When two are connected, say which one you mean when you ask Claude Code to change something.

## 9. Remove it

In the folder where you added it:

```powershell
claude mcp remove atelier
```

This only removes the connection. Your project and the built file stay as they are.

## 10. Problems and fixes

**`claude mcp get atelier` says it failed to connect, or `atelier` isn't in `/mcp`.**
Run the helper yourself to see its message. Use your own paths:

```powershell
node "<Atelier folder>\packages\mcp-server\dist\atelier-mcp.mjs" --project "<project folder>"
```

If it works, it prints `atelier-mcp: serving one project on stdio` and waits. Press Ctrl+C to stop it. Otherwise read the message:

- **`Cannot find module '...atelier-mcp.mjs'`**: it isn't built, or the path is wrong. Do step 2, and check `<Atelier folder>`.
- **`The project folder doesn't exist.`**: the project path is wrong or the folder was moved. See "I moved the folder" below.
- **`That folder isn't an Atelier project: it has no atelier.json.`**: you gave a folder without `atelier.json`. Use the folder that holds the file.
- **`The project folder must be a full path.`**: start the path with a drive letter, like `C:\`.
- **`The project folder must not contain "..".`**: write the whole path without `..`.
- **`The project folder must be on a local drive, not a network or device path.`**: copy the project to a local drive.
- **`Folder names can't end with a space or dot.`**: rename the folder.
- **`Missing --project`** or **`Unknown argument`**: part of the command was lost. Remove the connection and add it again from step 3.

**A run from Atelier ends with "finished without marking the request done", or the helper says `atelier.agent.json can't be used (requests.0.model: isn't expected here)`.**
The helper is older than Atelier. Rebuild it (step 2), then restart Claude Code if you also use it by hand.

If nothing is wrong there, `atelier` may be missing because you started Claude Code in a different folder than the one where you ran `claude mcp add`. Start it in that folder, or add the connection again where you are.

**"The project changed since you read it, so nothing was written."**
Not a fault. You, Atelier or another program saved the project after Claude Code last read it, so Claude Code's change was refused to protect your work. Claude Code reads the board again and redoes what is still needed. If it doesn't, ask it to read the board again.

**"Another program is saving this project. Try again in a moment."**
Another save is under way. While a save runs, a file named `atelier.json.lock` sits next to `atelier.json`. Wait a few seconds and ask again. If a program crashed and left the file behind, it is cleaned up on its own once that program is gone, or after ten minutes.

**A message that starts with "atelier.json is invalid:" or "atelier.json is not valid JSON:".**
`atelier.json` is broken, usually from a hand edit. Atelier keeps showing the last version that worked, and a banner says "Showing the last version that worked." Claude Code's tools refuse to read or write until the file is fixed. Fix it, or put back a copy from git or a backup. You don't need to restart anything, because the tools read the file every time.

**I moved or renamed the project folder.**
The connection still points at the old path. Remove it and add it again with the new path:

```powershell
claude mcp remove atelier
claude mcp add --transport stdio --scope local atelier -- node "<Atelier folder>\packages\mcp-server\dist\atelier-mcp.mjs" --project "<new project folder>"
```

The same applies if you move the repo: the path to `atelier-mcp.mjs` changes too.

**I updated Atelier, but Claude Code doesn't show the new tools or the command.**
Build again (step 2), then restart Claude Code, or type `/mcp` and reconnect `atelier`. Claude Code keeps the old helper running until you do.

**I can't find the command.**
Type `/` and look for an entry ending in `handle_requests` marked `(MCP)`. It starts with the name you gave the connection, not always `atelier`. If nothing shows, `/mcp` should list the connection as connected; if it doesn't, see the first problem above.

**"atelier.agent.json can't be used" from a request tool.**
The notes file next to `atelier.json` is damaged. The board tools still work. In Atelier, choose to start a new agent file; the old one is kept beside it with `broken` in its name. If the message says the file was made by a newer version of Atelier, don't start a new one: update Atelier, build again and restart Claude Code (step 2). After a board change you may also see "couldn't be added to Recent edits": the change was saved, only the entry in the list is missing.

**Claude Code changes things, but I see nothing in Atelier.**
Check that Atelier has open the same folder that you connected. A copy is a different project. If Atelier shows "Atelier can't watch this project folder for changes", close the project and open it again.

**"Something went wrong inside the Atelier server and nothing was changed. Try once more; if it happens again, tell the person."**
Try once more. If it happens again, run the helper yourself, as above, and look at what it prints.
