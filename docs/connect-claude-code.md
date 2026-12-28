# Connect Claude Code to an Atelier project

This guide is for someone who has never used MCP. You do not need to know what it is. Follow the steps from top to bottom.

## 1. What this does, and what you need

Atelier has a small helper program, an MCP server, that lets your own Claude Code read and change the boards in one Atelier project. When Claude Code changes a board, the open canvas in Atelier follows along.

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

Build again after you pull new changes to the repo.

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

You want to see `Connected` next to `Status:`. If it says `Failed to connect`, go to step 9. Claude Code itself only says that the connection closed; step 9 shows you the real reason.

Then start Claude Code in that folder and type `/mcp`. The list should show `atelier` as connected, with a count of 5 tools (step 6).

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

There are five tools:

| Tool | In plain words |
| --- | --- |
| `list_boards` | Lists the boards: their names, kinds, how many nodes they hold, and their screens. Read only. |
| `get_brain` | Reads the project brain: brand, audience, rules, design tokens (colours, spacing, corner radius, type) and component mappings. It also returns a short guide to the node format. Read only. |
| `get_board` | Reads one board as a tree of nodes. A big board comes back as an outline, and Claude can then ask for one part at a time. Read only. |
| `create_board` | Adds a new board. It only adds, so it can't overwrite anything. |
| `patch_board` | Changes one board with a list of steps. The steps are: insert, update, move, remove, set the canvas position of a screen, and rename the board. The steps apply together or not at all. |

What this means:

- Claude Code can only reach **this project**. No tool takes a path, so it can't open other files or folders.
- It **can't delete a board**. There is no tool for that.
- It **can remove parts inside a board**, such as a screen or a button. Removing a node removes everything inside it. The root of a board can't be removed.
- Every change is saved to `atelier.json` straight away.
- **Nothing is undone automatically.** There is no undo. Before you let Claude Code change a real project, commit `atelier.json` to git or copy the project folder.
- A change that would make `atelier.json` invalid is refused, and nothing is written.

## 7. Several projects

Make one connection for each project, each with its own name. Run the command from step 3 again, with a new name and the other project's folder:

```powershell
claude mcp add --transport stdio --scope local atelier-kestrel -- node "<Atelier folder>\packages\mcp-server\dist\atelier-mcp.mjs" --project "<other project folder>"
```

A connection can only point at one project. When two are connected, say which one you mean when you ask Claude Code to change something.

## 8. Remove it

In the folder where you added it:

```powershell
claude mcp remove atelier
```

This only removes the connection. Your project and the built file stay as they are.

## 9. Problems and fixes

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

**Claude Code changes things, but I see nothing in Atelier.**
Check that Atelier has open the same folder that you connected. A copy is a different project. If Atelier shows "Atelier can't watch this project folder for changes", close the project and open it again.

**"Something went wrong inside the Atelier server and nothing was changed. Try once more; if it happens again, tell the person."**
Try once more. If it happens again, run the helper yourself, as above, and look at what it prints.
