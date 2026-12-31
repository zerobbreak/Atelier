<h1 align="center">Atelier</h1>

<p align="center">Design with Claude without explaining your project again for every screen.</p>

<p align="center">
  <a href="#get-started"><strong>Get started</strong></a> ·
  <a href="docs/connect-claude-code.md">Connect Claude Code</a> ·
  <a href="#where-it-stands">Status</a> ·
  <a href="#documentation">Docs</a>
</p>

Atelier is a desktop design app for people who design and build with AI. Your brand, rules, screens and components live in one project, and your own Claude Code reads them and works on the same boards you are looking at.

It is early. You can edit boards yourself, and have Claude Code suggest changes or make them. [See what works](#where-it-stands).

## The problem

Designing with AI usually goes like this:

- **Every chat starts from nothing.** You explain the brand, the audience and the rules again for each canvas.
- **Designs live on islands.** A screen, the components it uses and the flow it belongs to don't know about each other.
- **The mockup isn't the product.** Someone rebuilds it in code, and the two drift apart.

In Atelier each project has one **project brain** (brand, audience, rules, tokens, component mappings), and every board uses it. Boards are structured trees of frames, text and components rather than loose shapes, so a design can become code instead of being redrawn. Code export is the goal and is not built yet.

## What you get

- **One context for everything.** Set the brand and rules once. Claude Code reads them before it changes a board.
- **Your Claude, your subscription.** Atelier has no API keys and calls no model itself. It starts the Claude Code you are already signed in to, and you pick the model per request (Haiku, Sonnet or Opus) so a small change doesn't spend a big model's share of your plan.
- **You decide.** Type a request in Atelier and send it. Claude's suggestions wait on the canvas until you accept or dismiss them. (You can also run the `handle_requests` command in your own Claude Code.)
- **Watch it happen.** The open canvas follows the project file, so changes appear as Claude Code makes them.
- **Tokens, not guesses.** Colours, spacing, radius and type come from named tokens, in light and dark.
- **Files you own.** A project is a folder on your computer, and the design lives in `atelier.json`. Read it, diff it, commit it.

## How it works

```mermaid
flowchart LR
  You([You]) --> App[Atelier desktop app]
  You --> Claude[Your Claude Code]
  Claude -->|MCP| Tools[Atelier board tools]
  Tools --> File[(atelier.json)]
  App <--> File
```

The board tools are a small local MCP server that can reach one project and nothing else. It works whether or not Atelier is open.

## Get started

There is no installer yet, so you run Atelier from source. It is developed on Windows and has not been tested on macOS or Linux.

You need:

- [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io) (developed with Node 24 and pnpm 11)
- [Claude Code](https://claude.com/product/claude-code), signed in (`claude auth login`)

```powershell
git clone https://github.com/zerobbreak/Atelier.git
cd Atelier
pnpm install
pnpm dev
```

To start with something on the canvas, copy the sample project out of the repo and open the copy. [fixtures/README.md](fixtures/README.md) has the steps.

### Let Claude Code work on your boards

Build the board tools, then add them to Claude Code with the full path to your project folder:

```powershell
pnpm --filter @atelier/mcp-server build
claude mcp add --transport stdio --scope local atelier -- node "<Atelier folder>\packages\mcp-server\dist\atelier-mcp.mjs" --project "<project folder>"
```

Then ask it something like *"Read the project brain, then create a Help board with two phone screens that use our colours and type."*

Changes made this way are saved straight away. Atelier lists them under Recent edits, where you can revert most of them; a new board or a very large change can't be reverted there, so commit or copy `atelier.json` before a big job.

To ask from inside Atelier instead, pick a model and type a request in the prompt bar under the canvas. Atelier runs it with your signed-in Claude Code, and the answers come back as suggestions to accept or dismiss. (`handle_requests` in Claude Code still works.) The [connection guide](docs/connect-claude-code.md) explains each step and what to do when it fails.

### Hand a screen to another agent

On a Handoff board, pick a screen and choose **Hand off…**. Atelier writes a folder, `handoff/<screen>/`, in your project with a prompt (`PROMPT.md`), pictures of the screen and its components, and the exact design as `design.json`. It can then open Claude Code or Codex in a terminal in your code folder, pointed at that prompt. Your own approval settings apply there. For any other agent, make only the folder and give it the prompt.

## Where it stands

| Area | Today |
| --- | --- |
| Projects: create, open and edit the brain | Works |
| Link Claude artifacts to a project (needs a separate Atelier account) | Works |
| Workspace: board tabs, split view, layers, assets, pan, zoom, light and dark | Works |
| Editing on the canvas, with undo and redo | Works |
| Claude Code: list, read, create and change boards | Works |
| Asking Claude from inside the app, then accepting, dismissing or reverting | Works |
| Components, research and flow boards with their own views | Works |
| Board graph, with links between boards | Works |
| Handoff view, and handing a screen to Claude Code or Codex with a prompt, pictures and design details | Works on Windows; elsewhere it makes the folder and a command to copy |
| Requests panel: your requests, what Claude is doing, and its suggestions in one list | Works |
| Code export, checked against the design | Planned |
| Skills and a team of agents (UX, copy, accessibility, QA) | Planned |
| Installers | Planned |

The current plan is [docs/plans/004-board-design.md](docs/plans/004-board-design.md).

## Documentation

- [Connect Claude Code](docs/connect-claude-code.md)
- [Sample projects](fixtures/README.md)
- [Backend and accounts](docs/backend.md)
- [Design canvas research](docs/research/design-canvas.md)
- [Plans](docs/plans)

## Development

Electron with a TypeScript main process, and a React, Vite and Tailwind v4 renderer. The canvas uses React Flow for panning and zooming, with Atelier's own renderer inside it.

From the repo root, `pnpm typecheck`, `pnpm test` and `pnpm build` run in every package that has them.

| Folder | What's in it |
| --- | --- |
| `apps/desktop/` | The Electron app: main, preload and renderer |
| `apps/api/` | The Neon Function behind Atelier accounts |
| `packages/schema/` | Zod schemas for projects, boards, nodes and tokens, plus the board operations |
| `packages/project-store/` | Reads, validates and saves `atelier.json`, locked so two programs never write at once |
| `packages/mcp-server/` | The board tools for Claude Code |
| `fixtures/` | Sample data for development. Nothing ships it |
| `docs/` | Plans, research and guides |

## License

No license has been chosen yet, so all rights are reserved.
