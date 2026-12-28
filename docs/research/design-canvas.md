# Design canvas research: how Atelier should build it

Researched 2026-12-28. Repo activity, versions and licences are as read on that date.

## Short answer

**Assemble from libraries. Do not adopt a whole project.** Use `@xyflow/react` (MIT) for the pan/zoom surface and artboard placement, write Atelier's own node-tree renderer, selection overlay and inspector, and use Onlook (Apache-2.0) as the closest reference for an Electron canvas that agents drive over MCP.

This changes one line of the design doc, which says "Own DOM canvas … CSS-transform pan and zoom". React Flow is still a DOM canvas with a CSS-transform viewport, but it saves writing the camera code. It is already the planned board-graph library.

The smallest first slice needs no MCP at all: render artboards from `atelier.json`, select a node, and reload when the file changes.

## 0. What Atelier has today

- A `Board` has one `root` node and no position or size on a canvas. `Node` has `size` and flex/grid `layout` but no `x`/`y` (`packages/schema/src/project.ts`). **A canvas with many artboards needs a schema decision.**
- Every schema object is `.strict()` and `schemaVersion` is the literal `1`, so an older build rejects a file with a new key (same file).
- The renderer is sandboxed with context isolation (`apps/desktop/src/main/window.ts`), and its CSP is `default-src 'self'` with no `script-src` override (`apps/desktop/src/renderer/index.html`).
- No canvas code exists yet. The Project home tile says it is "Coming in the canvas milestone" (`apps/desktop/src/renderer/src/screens/ProjectHome.tsx`).

## 1. How Claude Design works

### 1.1 Product behaviour (public sources)

- Launched 17 April 2026 as an Anthropic Labs research preview. You refine by chat, inline comments, direct edits, or sliders that Claude makes for spacing, colour and layout. It could export to Canva, PDF, PPTX or HTML and hand off a bundle to Claude Code. [Announcement](https://www.anthropic.com/news/claude-design-anthropic-labs)
- The standalone site claude.ai/design **closed on 14 December 2026**. Designs are now a template of Claude artifacts. Moved projects open one page at a time until "Convert to Artboards"; chats and comments did not move. [Move article](https://support.claude.com/en/articles/17440474-move-from-standalone-claude-design-to-claude)
- "A design is a canvas of artboards. Each artboard holds layers … and a layer can hold other layers." There is a properties panel, a layers list, a floating selection toolbar, layout guides, zoom-to-fit, and undo/redo. A layer inside a row, column or grid **reorders** when nudged; a freely placed one moves by pixels. [Get started](https://support.claude.com/en/articles/14604416-get-started-with-claude-design)
- Recommended split: comments for component-level fixes, chat for structural changes, direct edits for visual tweaks. [Get started](https://support.claude.com/en/articles/14604416-get-started-with-claude-design)
- Stated limits: inline comments sometimes do not appear, multi-person editing is basic, and there is no version history. [Get started](https://support.claude.com/en/articles/14604416-get-started-with-claude-design)

### 1.2 Artboard file format and editing

Source for this subsection: the instructions Anthropic ships with the "Design" artifact type ([type page](https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd); files `SKILL.md`, `reference/format.md`, `reference/what-people-can-do.md`, `reference/view-state.md`). They need a signed-in Claude account and are **not public web docs**, and they can change without notice. I read them through the Claude artifacts connector, plus the index file of the user's own "Atelier concept design" canvas. I did not open the editor or runtime code. This describes behaviour only.

- **One index, one file per artboard.** `project/canvas.json` holds each artboard's `x`, `y`, `w`, `h`, title and flags, a back-to-front `order`, optional pages, and free notes (titles, stickies, shapes). Each artboard is a self-contained `.dc.html` file.
- **An artboard is real HTML.** It has a template with inline styles and flex/grid layout, `{{name}}` placeholders (lookups only, no expressions), conditional and loop tags, child-component imports, and a small JavaScript class that supplies values and handlers.
- **Tweaks** are props declared in the artboard with an editor type (colour, number range, enum, boolean, text) and shown as controls. The guidance is to declare a few cross-cutting levers, not copy.
- **Direct editing changes the file.** The properties panel edits inline styles. Edits save automatically. Undo covers only the person's own steps.
- **Isolation.** Design content runs only inside a sandboxed preview iframe, because it is untrusted cross-user input.
- **Selection as data.** The agent is told what the viewer sees and has selected. An element is addressed by file plus its template position (document-order number and child-index path). One element in a loop counts as one selection.
- **Concurrency.** A publish over a hand edit is refused and names the file to re-read.
- **Large canvases** draw only the artboards near the view.

### 1.3 Programmatic use and export

- **From Claude Code:** `/design <brief>` publishes a canvas of editable artboards. You can export each artboard as PNG or PDF. [Commands](https://code.claude.com/docs/en/commands.md), [Artifacts](https://code.claude.com/docs/en/artifacts#draft-a-design-canvas), [release note](https://code.claude.com/docs/en/whats-new/2026-w34)
- **Reading and updating:** given an artifact URL, Claude Code can read it, save the page source to a local file, and publish a new version. [Artifacts](https://code.claude.com/docs/en/artifacts)
- **`/design-sync`** publishes a React design system to claude.ai. It moves design systems, not canvases. [Artifacts](https://code.claude.com/docs/en/artifacts#sync-a-design-system-from-your-repository)
- **Manual export:** HTML, PDF, PNG, ZIP, or send to partner tools. [Get started](https://support.claude.com/en/articles/14604416-get-started-with-claude-design). The ZIP "Entire project" option contains the source files (type instructions above).
- **Observed in this session:** the claude.ai artifacts connector can list, read and publish a canvas's `project/` files.
- **Not found:** any documented public REST API for Claude Design. The announcement said easier integrations were coming ([announcement](https://www.anthropic.com/news/claude-design-anthropic-labs)); I found no published spec for them.

**For Atelier:** the design doc notes (2026-12-18) that the `claude` CLI has no artifacts connector, so artifact details are typed by hand. The Claude Code docs above now describe reading an artifact by URL, so that is worth re-checking. Importing `.dc.html` into the node tree would be lossy, because artboards contain arbitrary HTML and JavaScript.

## 2. Open-source options

"Real DOM" means the designed screen is HTML elements you can measure, not pixels painted on a canvas element.

### 2.1 Whole products

| Project | Licence (LICENSE file) | Activity | Screens | Embed in Atelier? |
| --- | --- | --- | --- | --- |
| [Onlook](https://github.com/onlook-dev/onlook) | [Apache-2.0](https://github.com/onlook-dev/onlook/blob/main/LICENSE) (icons, brand art and sounds excluded, per [README](https://github.com/onlook-dev/onlook#license)) | Pushed 12-27; v2.0.2 (11-19) | Real, in Electron `<webview>` | No, it is an app. Best reference. |
| [Doop](https://github.com/doop-design/doop) | [AGPL-3.0](https://github.com/doop-design/doop/blob/main/LICENSE) | Pushed 12-28; v0.20.0 (12-24) | Real, sandboxed iframes | No: a web app with its own server, and AGPL |
| [Open Design](https://github.com/nexu-io/open-design) | [Apache-2.0](https://github.com/nexu-io/open-design/blob/main/LICENSE) | Pushed 12-28; v0.27.4 (12-09) | Real, sandboxed iframe | No, a full product. I found no multi-artboard canvas. |
| [Open CoDesign](https://github.com/OpenCoworkAI/open-codesign) | [MIT](https://github.com/OpenCoworkAI/open-codesign/blob/main/LICENSE) | Pushed 12-25; v0.5.1 (12-24) | Real, sandboxed iframe | No, but same stack (Electron, React 19, Tailwind v4) |
| [Atelier (other project)](https://github.com/micaveli/atelier) | [MIT](https://github.com/micaveli/atelier/blob/main/LICENSE) | Pushed 12-11; 0 stars, no release | Real, sandboxed iframes | No, Next.js app. **Same name as ours.** |
| [OpenChamber Design Studio](https://github.com/lastonoga/openchamber-design-studio) | [MIT](https://github.com/lastonoga/openchamber-design-studio/blob/main/LICENSE) | Pushed 10-15 | Previews your running app in a real Chrome window | No, an extension for another app |
| [Penpot](https://github.com/penpot/penpot) | [MPL-2.0](https://github.com/penpot/penpot/blob/develop/LICENSE) | Pushed 12-28; 2.20.0 (12-09) | **Not real DOM**: WebGL/WASM renderer, default for new accounts ([release notes](https://github.com/penpot/penpot/releases/tag/2.20.0)) | No: ClojureScript app with its own backend ([architecture](https://help.penpot.app/technical-guide/developer/architecture/)) |
| [Webstudio](https://github.com/webstudio-is/webstudio) | [AGPL-3.0](https://github.com/webstudio-is/webstudio/blob/main/LICENSE) | Pushed 12-28; 0.317.0 (12-18) | Real, in a [canvas iframe](https://github.com/webstudio-is/webstudio/blob/main/apps/builder/app/builder/features/workspace/canvas-iframe.tsx) | No: hosted web builder, AGPL |

All dates are 2026.

**Onlook in detail.** It is now a local-first Electron + React 19 + React Flow desktop app that connects your own Claude Code or Codex account, runs your repo's dev server, and shows the live app in frames on an infinite canvas ([README](https://github.com/onlook-dev/onlook)). Useful code to read:

- [`Canvas.tsx`](https://github.com/onlook-dev/onlook/blob/main/apps/studio/src/renderer/src/canvas/Canvas.tsx): React Flow as the surface.
- [`FrameNode.tsx`](https://github.com/onlook-dev/onlook/blob/main/apps/studio/src/renderer/src/canvas/frame/FrameNode.tsx): a frame as a custom node, with covers and thumbnails for idle frames.
- [`guest.ts`](https://github.com/onlook-dev/onlook/blob/main/apps/studio/src/preload/guest.ts): element picking inside the frame, drawing outlines in its own overlay without mutating the page.
- [MCP README](https://github.com/onlook-dev/onlook/blob/main/apps/studio/src/main/mcp/README.md): a localhost HTTP MCP server with a token, plus a stdio bridge, so an external Claude Code can drive the canvas. Its connect steps are written for macOS.

It edits real repo code, not a node tree, so it cannot be Atelier's base without replacing Atelier's model. Its `<webview>` choice should not be copied: Electron [recommends against `<webview>`](https://www.electronjs.org/docs/latest/api/webview-tag).

**Doop in detail.** The closest to Claude Design: frames of real HTML, pages, comments, inspector and MCP ([README](https://github.com/doop-design/doop)). Ideas to take (not code, because of AGPL): the camera has its own store so pan/zoom does not re-render everything ([`camera.ts`](https://github.com/doop-design/doop/blob/main/src/lib/camera.ts)); offscreen frames are parked without being reloaded, and zoom is counter-applied for correct units and sharpness ([`FrameSurface.tsx`](https://github.com/doop-design/doop/blob/main/src/components/frame/FrameSurface.tsx)); the parent talks to sandboxed frames over messages ([`frameBridge.ts`](https://github.com/doop-design/doop/blob/main/src/lib/frameBridge.ts)).

**Licence caution.** Open CoDesign vendors a [`design-canvas.jsx`](https://github.com/OpenCoworkAI/open-codesign/blob/main/packages/runtime/vendor/design-canvas.jsx) pan/zoom wrapper with artboards. Its opening lines carry no attribution and I could not establish where it came from. Do not copy it.

### 2.2 Editors and frameworks

| Library | Licence | Activity | Screens | Fit for Atelier |
| --- | --- | --- | --- | --- |
| [Puck](https://github.com/puckeditor/puck) | [MIT](https://github.com/puckeditor/puck/blob/main/LICENSE) | 0.24.3 (12-14); React 18/19 | Real, [same-origin iframe](https://puckeditor.com/docs/integrating-puck/viewports) | Embeddable, but edits its own component data in one page, not a multi-artboard tree |
| [Craft.js](https://github.com/prevwong/craft.js) | [MIT](https://github.com/prevwong/craft.js/blob/main/LICENSE) | **Last push 2025-02-14** | Real, your React tree | Would make its state the source of truth. No pan/zoom. |
| [GrapesJS](https://github.com/GrapesJS/grapesjs) | [BSD-3-Clause](https://github.com/GrapesJS/grapesjs/blob/dev/LICENSE) | v0.23.9 (11-03) | Real, [iframe frames](https://github.com/GrapesJS/grapesjs/blob/dev/packages/core/src/canvas/view/FrameView.ts) | Its own HTML/CSS model. Infinite canvas is [marked experimental](https://github.com/GrapesJS/grapesjs/blob/dev/packages/core/src/canvas/config/config.ts). |
| [tldraw](https://github.com/tldraw/tldraw) | [**Custom, not open source**](https://github.com/tldraw/tldraw/blob/main/LICENSE.md) | v5.7.0 (12-02) | DOM inside shapes via [`HTMLContainer`](https://tldraw.dev/docs/shapes) | Production use needs a trial, commercial or non-commercial hobby [licence key](https://tldraw.dev/community/license). Avoid. |

### 2.3 Building blocks

| Library | Licence | Activity | What it does | Verdict |
| --- | --- | --- | --- | --- |
| [React Flow](https://github.com/xyflow/xyflow) | [MIT](https://github.com/xyflow/xyflow/blob/main/LICENSE) | `@xyflow/react` pushed 12-23; React >=18 | Pan/zoom, DOM nodes, drag, selection, optional [visible-only rendering](https://reactflow.dev/api-reference/react-flow) | **Use** |
| [react-zoom-pan-pinch](https://github.com/BetterTyped/react-zoom-pan-pinch) | [MIT](https://github.com/BetterTyped/react-zoom-pan-pinch/blob/master/LICENSE) | v4.4.0 (11-19) | Pan/zoom of DOM only | Fallback |
| [anvaka/panzoom](https://github.com/anvaka/panzoom) | [MIT](https://github.com/anvaka/panzoom/blob/main/LICENSE) | pushed 03-30 | Pan/zoom of DOM or SVG | Fallback |
| [timmywil/panzoom](https://github.com/timmywil/panzoom) | [MIT](https://github.com/timmywil/panzoom/blob/main/MIT-License.txt) | 4.6.2 (04-02) | Pan/zoom | Fallback |
| [Moveable](https://github.com/daybrush/moveable) | [MIT](https://github.com/daybrush/moveable/blob/master/LICENSE) | **Last release Dec 2023** | Drag, resize, rotate handles | Skip |
| [Selecto](https://github.com/daybrush/selecto) | [MIT](https://github.com/daybrush/selecto/blob/master/LICENSE) | **Last release Dec 2023** | Marquee selection | Skip |
| [infinite-viewer](https://github.com/daybrush/infinite-viewer) | [MIT](https://github.com/daybrush/infinite-viewer/blob/master/LICENSE) | **Last release Oct 2023** | Scrollable infinite viewer | Skip |

React Flow shows an attribution link. MIT allows hiding it; the maintainers [ask you to subscribe if you do](https://reactflow.dev/learn/troubleshooting/remove-attribution). Onlook hides it and ships the licence notice (comment in its `Canvas.tsx`).

## 3. Recommendation

### 3.1 Reuse a whole project, or assemble

| Option | Gain | Cost |
| --- | --- | --- |
| Fork Onlook | Working canvas, agent connection, MCP, Apache-2.0 | Built around live repo code; you would rip out the model and keep a large codebase |
| Fork Doop | Most Claude-Design-like | AGPL obligations, server-and-database web app, HTML strings instead of a node tree |
| Puck / GrapesJS / Craft.js | Inspector and drag and drop | Their data model replaces or shadows `atelier.json`; no multi-artboard surface that I would rely on |
| **Assemble (recommended)** | Node tree stays the only source of truth, which the design-to-code goal needs | You write renderer, selection, inspector and patching |

The deciding point is that Atelier stores a typed tree with tokens. None of the projects above edits such a tree.

### 3.2 Architecture

```text
atelier.json ──► main process: patch → Zod validate → atomic write ──► IPC ──► renderer
                      ▲                    ▲                                    │
                 file watcher          MCP tools ◄── Claude Code                │
                                                                                ▼
                                    React Flow surface → one node per artboard → renderNode(tree, tokens)
                                    selection overlay (screen coordinates) + inspector
```

1. **Where artboards live.** Treat each direct `frame` child of a `screens` board's `root` as an artboard, and add an optional `Board.layout: Record<nodeId, {x, y}>` for positions. Keeping positions out of `Node` keeps canvas placement out of exported code.
2. **Rendering.** A pure function `renderNode(node, tokens, theme, breakpoint)` returns React elements with inline styles and a `data-node-id`. Start in the renderer's own document, with `all: initial` on each artboard root so app styles do not inherit in. Keep the function free of app imports so it can move into an iframe later.
   - An iframe or shadow root isolates better; the products above that render arbitrary HTML use a frame or webview. Atelier renders its own validated data, so it can start without one.
   - Move to iframes when components run real repo code. A `srcdoc` iframe inherits the page CSP, so that needs a CSP decision.
3. **Style safety.** `Node.style` accepts any key and string, and agents write it. Allow-list CSS properties and reject `url(` and other remote references in the renderer.
4. **Selecting.** Use `elementsFromPoint` or event targets and pick the `data-node-id`: click selects the outer layer, double-click goes deeper, Escape goes up.
5. **Measuring.** `getBoundingClientRect()` includes CSS transforms, while layout ignores them ([CSS Transforms](https://www.w3.org/TR/css-transforms-1/)). Draw outlines from client rects; take design-space sizes from layout values, or divide by the zoom.
6. **Editing.** Because layout is flexbox, direct manipulation means changing data: resize sets `size`, drag reorders or reparents `children`, and the inspector picks tokens. Free x/y handles (Moveable) do not fit inside artboards.
7. **Comments and tweaks.** Pin comments to node ids (needs a schema field). Tweaks map to token values and component variants. Node ids are sturdier than the template positions Claude Design uses.
8. **Agent tools.** `get_board`, `get_selection`, `patch_nodes`, `measure_dom`.
   - For Claude sessions the app starts itself, use the Agent SDK's [in-process MCP server](https://code.claude.com/docs/en/agent-sdk/custom-tools).
   - For the user's **own terminal Claude Code**, in-process tools are not reachable. The app must also serve MCP over [HTTP or stdio](https://code.claude.com/docs/en/mcp). Bind to 127.0.0.1, validate `Origin`, and require a token ([MCP transport spec](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)).
9. **Conflicts and undo.** Give each write a revision number and reject stale patches. Keep one undo history that covers agent edits too, with git checkpoints as planned.

### 3.3 Smallest first slice

Read-only canvas with live reload.

1. Add `Board.layout` to the schema (optional, so current files still open).
2. `renderNode` for `frame` and `text`, with token lookup; `component` and `slot` show labelled placeholders.
3. A Board screen with React Flow: one node per artboard, title bar as the drag handle, zoom to fit.
4. Click a node inside an artboard to outline it and show its properties, read-only.
5. Watch `atelier.json`; on change, re-validate and push to the renderer. Keep the last good render if the new file is invalid.

Done when: a sample file with about ten artboards pans and zooms smoothly, text is sharp after zooming, outlines line up at any zoom, and asking your own Claude Code to edit `atelier.json` updates the screen.

Next slices, in order: localhost MCP server with `get_selection` and `patch_nodes`; inspector edits and undo; comments; drag to reorder and resize; culling for large boards.

## 4. Not verified

- Claude Design: I did not use the editor or read its code. How it renders selection overlays and writes direct edits back is not documented. The contents of the Claude Code handoff bundle are not listed in any official page I read.
- The `.dc.html` details come from account-gated instructions, not public docs.
- Open Design and Open CoDesign: judged from READMEs, licences and file names, not a full code read or a run. "No multi-artboard canvas" is not proof of absence.
- No candidate was installed or run, so rendering quality, performance and Windows behaviour are untested.
- React Flow: text sharpness under zoom, and gesture conflicts with clicks inside large nodes, need the first slice to confirm (`nodrag`/`nopan` handling).
- Licence readings cover the top-level LICENSE file only, not every subfolder or dependency. This is not legal advice.
- Anthropic's terms for third-party apps using subscription sign-in were not re-checked (an open risk in the design doc).
- The search for newer projects used web and GitHub search and may have missed some.
