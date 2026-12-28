# Fixtures

Development-only sample data. Nothing in `apps/` or `packages/` imports it, and it never ships with the app.

## `canvas-sample`

A small project for trying the canvas: **Kestrel Bay Ferries**, an invented ferry timetable and ticket app for a harbour town. Everything in it (the town, the routes, the vessels, the fares) is made up.

- **Brain:** brand, audience, five rules, 13 colours (light and dark), 8 space steps, 3 radii, 6 type styles, 2 component mappings. The mapped code paths are illustrative; they don't exist in this repo.
- **Board "Main screens":** ten artboards. Seven phone screens (390 wide) and three desktop screens (1280 wide): home, timetable, sailing detail, ticket form, confirmation, empty state, payment error, and three web pages. Eight are placed in `layout` in two rows, 80px apart sideways and 160px between rows. Two are left out on purpose so you can see automatic placement: `pay-error` (phone) and `web-plan` (desktop).
- **Board "Components":** buttons, form fields, cards and badges, and a library artboard with two `component` nodes and an empty `slot`.

It uses every node feature once or more: row, column and grid layouts; hug, fill and fixed sizes; one- and two-word `align`; `wrap`; `font` tokens; tokens inside longer values (`1px solid color.line`); `states` on buttons and fields; `responsive` overrides on the web home page; and `a11y`.

## `checkout-sample`

A project for checking the board workspace: **Larkspur Goods**, an invented shop for notebooks and pens. It has every kind of board, so every tab and the board graph have something to show.

- **Screens:** eight phone screens (390 x 730) in two rows. Their buttons are `component` nodes that point at the Components board.
- **Components:** 17 artboards named `Group / Name`. The button artboards hold the sizes `sm`, `md` and `lg`, each with hover, focus, disabled and loading states.
- **Research:** three groups of notes (6, 4 and 3) and a reference.
- **Flows:** two flows with arrows. In the first, one step has no screen and some steps lead nowhere, on purpose.
- **Handoff**, and four small boards that don't open as tabs by themselves.

To use it, follow the steps below with `checkout-sample` and `atelier-checkout-sample` in place of the names shown.

## How to use it

Opening a project adds it to the recent list, and tools (including Atelier) may rewrite `atelier.json`. So copy the folder somewhere outside the repo first and open the copy.

From the repo root, in PowerShell:

```powershell
Copy-Item -Recurse .\fixtures\canvas-sample "$env:TEMP\atelier-canvas-sample"
```

The destination must not exist yet. If it does, `Copy-Item` puts the folder inside it instead. Delete the old copy first to start fresh:

```powershell
Remove-Item -Recurse -Force "$env:TEMP\atelier-canvas-sample"
```

Then start Atelier, sign in, choose **Open an existing project** on the project picker, and select `%TEMP%\atelier-canvas-sample`.

Prefer `$env:TEMP` to Desktop or Documents here: those folders may be synced by OneDrive, which can lock files while the app saves.
