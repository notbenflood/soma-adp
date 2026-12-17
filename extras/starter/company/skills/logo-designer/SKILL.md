---
name: "logo-designer"
slug: "logo-designer"
key: "soma-adp/starter/logo-designer"
description: "Design and iterate on logos as self-contained SVG assets, with concept exploration, refinement, preview HTML, favicon-size checks, PNG export, and optional repo integration. Use when the user asks to create, design, make, revise, iterate, export, or install a logo, brand mark, app icon, favicon, wordmark, or combination mark."
---

# Logo Designer

Design logos as clean SVG first. Export PNG sizes only after the user picks a final direction.

## Operating Rules

- Use the task’s designated output folder for generated review assets. In Soma ADP, use the task-owned output folder. Keep project source edits in their existing locations.
- Within that output folder, write generated files under `logos/` by default:

```text
logos/
  concepts/
  iterations/
  export/
  preview.html
```

- Ask only for missing decisions. If the user gives enough context, start generating.
- Do not use external fonts, remote images, or external SVG references.
- Do not rely on Claude-only tools such as `AskUserQuestion`, `Task`, `subagent_type`, or permission bypass modes.
- If Codex subagents are available and the user request benefits from parallel concept work, you may delegate distinct concept files to workers with disjoint output paths. Otherwise generate concepts yourself.
- When previewing local output in the Codex app, use absolute file links or rendered absolute image paths. For static HTML, give the absolute `preview.html` path.

## Phase 1: Brief

Gather context first when a repo, URL, product, or existing project is named:

- Product or brand name
- Purpose, audience, and category
- Existing colors, typography, UI style, and visual constraints
- Existing logo/favicon/app icon files

Then ask only the missing high-value questions:

1. Format: icon, wordmark, or combination mark
2. Style: minimal/geometric, playful/hand-drawn, bold/corporate, or match existing app style
3. Colors: use existing colors, choose a fitting palette, or specific colors
4. Platform sizes, only if a specific platform is named

Defaults when the user says to just make something:

- Icon-only
- 512x512 viewBox
- Minimal/geometric
- Palette chosen from project context, or a restrained original palette when no context exists

## SVG Rules

- Use `viewBox="0 0 W H"` with no fixed `width` or `height`.
- Use `512x512` for icons and `1024x512` for wordmarks or combination marks.
- Keep SVG self-contained: inline shapes, inline gradients only when justified, no external files.
- Prefer solid fills. Use gradients only when requested or clearly beneficial.
- Use system font stacks for live text, such as `font-family="Helvetica, Arial, sans-serif"`.
- Convert text to paths only when precision matters and the path data is practical to maintain.
- Group logical sections with stable IDs such as `id="icon"`, `id="wordmark"`, and `id="tagline"`.
- Design for 16-32px legibility: avoid thin strokes, tiny counters, fine decorative marks, and low-contrast details.
- Keep markup readable. Remove empty groups, redundant transforms, and unused definitions.

## Phase 2: Explore

For an open brief, generate 3–5 distinct concepts. For a targeted refinement, preserve the requested geometry and vary only the requested properties. Use a comparison grid to isolate color, weight, radius, and background treatments when those are the decisions.

Write concepts to:

```text
logos/concepts/concept-1.svg
logos/concepts/concept-2.svg
logos/concepts/concept-3.svg
```

For each concept, keep the prompt or working note specific:

- Target file path
- Format and viewBox
- Brand context
- Palette
- Creative direction
- SVG rules above

After concepts are written:

1. Generate `logos/preview.html`
2. Include one card per SVG
3. Describe each concept in one sentence
4. Ask which direction to refine

## Preview HTML

Use this template for `logos/preview.html`. Replace `{{PHASE}}` and `{{CARDS}}`.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Logo Preview - {{PHASE}}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #f6f6f4;
    color: #171717;
  }
  body.dark { background: #171717; color: #f6f6f4; }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 20px;
  }
  h1 { margin: 0; font-size: 20px; letter-spacing: 0; }
  button {
    min-height: 36px;
    padding: 0 12px;
    border: 1px solid currentColor;
    border-radius: 6px;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 16px;
  }
  .card {
    border: 1px solid rgba(128, 128, 128, 0.35);
    border-radius: 8px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.7);
  }
  body.dark .card { background: rgba(255, 255, 255, 0.06); }
  .art {
    min-height: 220px;
    padding: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #fff;
  }
  body.dark .art { background: #242424; }
  .art img { max-width: 100%; max-height: 176px; }
  .label {
    padding: 10px 12px;
    border-top: 1px solid rgba(128, 128, 128, 0.25);
    font-size: 13px;
  }
  .size-check {
    margin-top: 24px;
    display: flex;
    gap: 24px;
    flex-wrap: wrap;
    align-items: end;
  }
  .sizes { display: flex; gap: 12px; align-items: end; }
  .sizes div { font-size: 12px; opacity: 0.7; text-align: center; }
</style>
</head>
<body>
  <header>
    <h1>Logo Preview - {{PHASE}}</h1>
    <button onclick="document.body.classList.toggle('dark')">Theme</button>
  </header>
  <main class="grid">
    {{CARDS}}
  </main>
</body>
</html>
```

Each card:

```html
<section class="card">
  <div class="art"><img src="{{PATH}}" alt="{{LABEL}}"></div>
  <div class="label">{{LABEL}}</div>
</section>
```

For refinement previews, add a favicon-size check below the grid:

```html
<section class="size-check">
  <div>
    <div class="label">{{LABEL}}</div>
    <div class="sizes">
      <div><img src="{{PATH}}" width="64" height="64"><br>64</div>
      <div><img src="{{PATH}}" width="32" height="32"><br>32</div>
      <div><img src="{{PATH}}" width="16" height="16"><br>16</div>
    </div>
  </div>
</section>
```

## Phase 3: Refine

Once the user picks a concept:

1. Copy the chosen SVG to `logos/iterations/iteration-1.svg`
2. Apply each user-requested change to a new incremented iteration file
3. Regenerate `logos/preview.html` after each iteration
4. Show the newest iterations first
5. Include the favicon-size check for icon-only logos

Use direct edits for specific feedback. Use batch variants only when the user asks to compare multiple directions, palettes, symbols, or layouts.

If a detail fails at 32px, say so and simplify: thicken strokes, remove decoration, increase contrast, or reduce shape count.

## Phase 4: Export

When the user approves a final direction:

1. Confirm the final source SVG if ambiguous
2. Create `logos/export/`
3. Copy the final SVG to `logos/export/logo.svg`
4. Run the bundled export script. It uses an available local converter and accepts the source SVG already in the output folder:

```bash
```

The script exports:

- `logo.svg`
- `logo-16.png`
- `logo-32.png`
- `logo-48.png`
- `logo-192.png`
- `logo-512.png`
- `logo-1024.png`
- `logo-2048.png`

If export fails because no converter is installed, report that clearly. Suggested converters:

- resvg
- sharp
- Inkscape
- librsvg

## Phase 5: Repo Integration

Only integrate into a repo when the user asks.

1. Find existing logo targets before adding files:
   - `public/favicon.svg`
   - `public/favicon.ico`
   - `public/apple-touch-icon.png`
   - `public/pwa-*.png`
   - `public/manifest.json`
   - `assets/logo.svg`
   - native app icon sets
2. Replace only assets the project already uses unless the user asks for new asset wiring.
3. Update manifests or metadata only when they already point at replaced assets or the user asks.
4. Run the smallest relevant verification: image dimensions, route/browser check, app build, or static asset check.
5. Summarize changed paths and exported sizes.
