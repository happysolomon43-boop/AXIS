# D25 recovered predecessor Detail excerpts

These are retained excerpts from the supplied FINAL deliveries, with original source line ranges. D25 and later effective Detail amendments control where they supersede historical definitions. This is a record of source recovery, not an executed acceptance result.

## Axis_Build_Delivery_D05.md, lines 175–184

#### BC-6 · Client conventions

- (a) Test hooks: every Surface root carries `data-surface`; the shell's three regions carry `data-region`; named parts carry `data-part`; a state carries `data-state`; the exact values are listed in each Surface Task.
- (b) Copy: every writer-facing string comes from one module `src/copy.ts` (an object `copy` with the keys named in each Task). Strings that the Blueprint or a DGAP states ("Start a new Book", "Add the first scene", "Adding...", "Draft only", "In Book, edited since upload", "Use 200 characters or fewer.", "Chapter N" and "Chapter N: title") are bound; every other string is developer copy with the value given here, which Pass 2 or DF-19 may replace without any behaviour change; tests assert only bound strings and hooks, never developer copy.
- (c) A control that cannot act now (empty title, request open, action not offered) keeps focus and sets `aria-disabled="true"`, ignores activation, and never uses the `disabled` attribute.
- (d) A write that fails or whose response is lost is never retried by the client; before its action is offered again the client re-reads the list it changes (DGAP-018 point 6).
- (e) After unmount no state is updated and no callback is called.
- (f) A read response is applied only if it belongs to the latest read started for that list.
- (g) Device setting: `src/device.ts` exports `getLastSeriesId(): string | null` and `setLastSeriesId(id: string): void` over `localStorage` key `axis.lastSeriesId`; any storage error is swallowed (read gives null, write does nothing).
- (h) Title input: trim the 25 whitespace characters W (Conventions); length is counted in code points; U+0000 anywhere makes the value invalid.

## Axis_Build_Delivery_D05.md, lines 210–405

#### BC-9 · Design values

- Source: the Axis UI Design Blueprint (written 19 November 2026; section numbers in square brackets).
- Every value is written once, here.
- The Surface Tasks and AXB-0035 cite these values by name, and an implementer needs nothing outside this Build context and the Task.
- A token `ax.a.b` is the custom property `--ax-a-b` (dots become hyphens).
- Appearance is plain CSS in files imported by the components (BC-4 still holds: no CSS library, no CSS-in-JS).

##### DV-1 · Themes [2.2, 8.1]

- `client/src/styles/tokens.css` holds three colour blocks: `:root, :root[data-theme="light"]` (the default; it also holds every non-colour token and the derived tokens of DV-3), `:root[data-theme="dark"]` and `:root[data-theme="sepia"]`.
- `color-scheme` is `light`, `dark`, `light`.
- Nothing in D05 sets `data-theme`, so only Light is reachable (DF-53).

##### DV-2 · Colour, shadow and per-theme tokens [2.2, 2.6, 8.1]

| Token | Light | Dark | Sepia |
|---|---|---|---|
| ax.color.surface.shell | #ECEBE6 | #0B0C0E | #D8CAAD |
| ax.color.surface.raised | #FCFCFA | #0E1012 | #F6EEDD |
| ax.color.border.hair | #D3D1CA | #26292D | #BFAF8F |
| ax.color.border.leaf | #A3A29C | #45494E | #968A6E |
| ax.color.border.control | #7E8186 | #72757A | #7A6D55 |
| ax.color.text.primary | #1B1C1E | #D9D6CD | #2B2418 |
| ax.color.text.secondary | #4A4D52 | #A9A79F | #4F4636 |
| ax.color.text.tertiary | #62656A | #94938E | #594F3D |
| ax.color.presence | #B26F06 | #F0B24A | #9A5C00 |
| ax.color.presence.tint | #F4DFB0 | #5A4520 | #E8C77A |
| ax.color.pencil | #2D5F8B | #7FB0DE | #1F4F7A |
| ax.color.pencil.tint | #DCE7F2 | #1B2733 | #C8D0D2 |
| ax.color.severity.break | #B42318 | #F2766B | #A31F14 |
| ax.color.scrim.light | rgba(27,28,30,.08) | rgba(0,0,0,.10) | rgba(43,36,24,.08) |
| ax.color.scrim.firm | rgba(27,28,30,.32) | rgba(0,0,0,.55) | rgba(43,36,24,.38) |
| ax.opacity.dim.focus | 0.72 | 0.6 | 0.72 |
| ax.shadow.overlay | 0 8px 24px -8px rgba(0,0,0,.24) | 0 8px 24px -8px rgba(0,0,0,.55) | 0 8px 24px -8px rgba(0,0,0,.24) |
| ax.shadow.popover | 0 6px 20px -6px rgba(0,0,0,.22) | 0 6px 20px -6px rgba(0,0,0,.55) | 0 6px 20px -6px rgba(0,0,0,.22) |
| ax.shadow.dialog | 0 16px 40px -12px rgba(0,0,0,.30) | 0 16px 40px -12px rgba(0,0,0,.55) | 0 16px 40px -12px rgba(0,0,0,.30) |
| ax.button.primary.bg | var(--ax-color-text-primary) | var(--ax-color-surface-raised) | var(--ax-color-text-primary) |
| ax.button.primary.fg | var(--ax-color-surface-raised) | var(--ax-color-text-primary) | var(--ax-color-surface-raised) |
| ax.button.primary.border-width | 0px | 2px | 0px |

Red (`ax.color.severity.break`) is declared and used by no D05 rule: red means a Break only. Presence and pencil colours are declared and unused (no Lamp, no pencil in D05).

##### DV-3 · Derived tokens, default block only [2.2, 2.5, 4.4]

- `--ax-color-focus: var(--ax-color-text-primary)`;
- `--ax-color-progress: var(--ax-color-border-control)`;
- `--ax-focus-gap: var(--ax-color-surface-shell)`;
- `--ax-tint-hover: color-mix(in srgb, var(--ax-color-text-primary) 6%, transparent)`;
- `--ax-tint-pressed: color-mix(in srgb, var(--ax-color-text-primary) 14%, transparent)`.

##### DV-4 · Type [2.3, 7.3]

`--ax-type-family-chrome: "Atkinson Hyperlegible Next", system-ui, sans-serif`; `--ax-type-family-mono: "Atkinson Hyperlegible Mono", ui-monospace, monospace`. Each step has four tokens, `--ax-type-<step>-size`, `-lh`, `-weight`, `-tracking`:

| Step | size | lh | weight | tracking |
|---|---|---|---|---|
| tag | 12px | 16px | 600 | 0.08em |
| mono | 12px | 16px | 400 | 0.01em |
| caption | 12px | 16px | 400 | 0.01em |
| small | 13px | 18px | 400 | 0 |
| body | 14px | 20px | 400 | 0 |
| label | 14px | 20px | 600 | 0 |
| lead | 16px | 24px | 400 | 0 |
| title-s | 16px | 22px | 600 | 0 |
| title | 20px | 26px | 600 | -0.01em |
| title-l | 28px | 34px | 600 | -0.01em |

Below 768 px (`@media (max-width: 767px)`, block `:root`) `--ax-type-body-size` is 15px and `--ax-type-body-lh` is 22px, and every `.ax-input` is 16px. Numerals in the Binder use `font-variant-numeric: tabular-nums lining-nums`.

##### DV-5 · Space, radius, layer, size, breakpoint [2.4 to 2.6, 3.7, 8.1]

- `--ax-space-1` to `--ax-space-10` are 2px, 4px, 8px, 12px, 16px, 24px, 32px, 48px, 64px, 96px.
- `--ax-radius-0` to `--ax-radius-4` are 0px, 3px, 5px, 8px, 10px; `--ax-radius-pill` is 999px.
- `--ax-z-base` 0, `-shell` 10, `-overlay` 30, `-popover` 40, `-dialog` 50, `-toast` 60, `-palette` 65, `-tooltip` 70.
- Sizes (`--ax-size-<name>`): strip 48px, binder 264px, binder-min 220px, binder-max 360px, drawer 380px, popover 320px, dialog 560px, search 560px, page-header 56px, page-body-max 880px, gutter 24px, status-line 28px, row 32px, row-touch 44px, binder-rail 56px, binder-numeral 28px, hit-min 24px, hit-touch 44px, onboarding 480px, button-wide 160px.
- Breakpoints (`--ax-bp-<name>`, reference values; media queries use the literals): wide 1360px, desktop 1024px, tablet 768px.

##### DV-6 · Opacity and motion [5.1, 5.6, 8.1]

- `--ax-opacity-disabled` 0.4, `-wash` 0.14, `-current-line` 0.06, `-stale-card` 0.7, `-apocrypha` 0.6, `-primary-hover` 0.92, `-primary-pressed` 0.86.
- Durations (`--ax-dur-<name>`): press 80ms, hover 120ms, chip 180ms, exit 160ms, enter 220ms, page 200ms, drawer-in 240ms, drawer-out 180ms, slow 600ms, lamp 420ms, lamp-up 240ms.
- `--ax-ease-out: cubic-bezier(0.16, 1, 0.3, 1)`, `--ax-ease-in: cubic-bezier(0.7, 0, 0.84, 1)`, `--ax-ease-state: cubic-bezier(0.4, 0, 0.2, 1)`.
- Dwells (`--ax-dwell-<name>`): tooltip 500ms, note 6000ms, title 2000ms, name 400ms.
- In D05 only hover and press tints move (hover 120 ms, ease-state; press 80 ms); everything else is instant; under reduced motion nothing transitions.

##### DV-7 · `client/src/styles/base.css` [4.1, 4.4, 2.5, 5.6]

Exactly these rules, in this order; the test compares every declaration whitespace-insensitively.

```css
*, *::before, *::after { box-sizing: border-box; }
html, body, #root { block-size: 100%; }
body {
  margin: 0;
  background-color: var(--ax-color-surface-shell);
  color: var(--ax-color-text-primary);
  font-family: var(--ax-type-family-chrome);
  font-size: var(--ax-type-body-size);
  line-height: var(--ax-type-body-lh);
  font-weight: var(--ax-type-body-weight);
}
[hidden] { display: none !important; }
:focus-visible, .ax-input:focus {
  outline: 2px solid var(--ax-color-focus);
  outline-offset: 2px;
  box-shadow: 0 0 0 2px var(--ax-focus-gap);
}
[aria-disabled="true"] { opacity: var(--ax-opacity-disabled); cursor: default; }
.ax-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--ax-space-3);
  block-size: 32px;
  padding-inline: var(--ax-space-4);
  border: 1px solid transparent;
  border-radius: var(--ax-radius-2);
  background-color: transparent;
  color: var(--ax-color-text-primary);
  font-family: inherit;
  font-size: var(--ax-type-label-size);
  line-height: var(--ax-type-label-lh);
  font-weight: var(--ax-type-label-weight);
  cursor: pointer;
  transition: background-color var(--ax-dur-hover) var(--ax-ease-state);
}
.ax-button--wide { min-inline-size: var(--ax-size-button-wide); }
.ax-button--primary {
  background-color: var(--ax-button-primary-bg);
  color: var(--ax-button-primary-fg);
  border: var(--ax-button-primary-border-width) solid var(--ax-color-text-primary);
}
.ax-button--primary:hover:not([aria-disabled="true"]) { opacity: var(--ax-opacity-primary-hover); }
.ax-button--primary:active:not([aria-disabled="true"]) { opacity: var(--ax-opacity-primary-pressed); }
.ax-button--secondary { border: 1px solid var(--ax-color-border-control); }
.ax-button--secondary:hover:not([aria-disabled="true"]) { background-color: var(--ax-tint-hover); }
.ax-button--secondary:active:not([aria-disabled="true"]) { background-color: var(--ax-tint-pressed); }
.ax-button--quiet:hover:not([aria-disabled="true"]) { background-color: var(--ax-tint-hover); }
.ax-button--quiet:active:not([aria-disabled="true"]) { background-color: var(--ax-tint-pressed); }
.ax-input {
  inline-size: 100%;
  block-size: 32px;
  padding-inline: var(--ax-space-3);
  border: 1px solid var(--ax-color-border-control);
  border-radius: var(--ax-radius-2);
  background-color: var(--ax-color-surface-raised);
  color: var(--ax-color-text-primary);
  caret-color: var(--ax-color-text-primary);
  font-family: inherit;
  font-size: var(--ax-type-body-size);
  line-height: var(--ax-type-body-lh);
}
.ax-field { display: flex; flex-direction: column; gap: var(--ax-space-2); }
.ax-field-label {
  font-size: var(--ax-type-caption-size);
  line-height: var(--ax-type-caption-lh);
  color: var(--ax-color-text-secondary);
}
.ax-field-message {
  display: flex;
  align-items: center;
  gap: var(--ax-space-3);
  margin: var(--ax-space-2) 0 0;
  font-size: var(--ax-type-caption-size);
  line-height: var(--ax-type-caption-lh);
  color: var(--ax-color-text-primary);
}
.ax-glyph-square {
  display: inline-block;
  flex: none;
  inline-size: 8px;
  block-size: 8px;
  background-color: var(--ax-color-text-primary);
}
.ax-status {
  margin: 0;
  font-size: var(--ax-type-body-size);
  line-height: var(--ax-type-body-lh);
  color: var(--ax-color-text-primary);
}
.ax-reading-rule {
  display: block;
  block-size: 1px;
  margin-block-start: var(--ax-space-2);
  background-image: repeating-linear-gradient(90deg, var(--ax-color-progress) 0, var(--ax-color-progress) 4px, transparent 4px, transparent 7px);
}
.ax-axis-motif { display: block; color: var(--ax-color-text-tertiary); }
.ax-glyph, .ax-chevron, .ax-mark { flex: none; }
@media (pointer: coarse) { .ax-button, .ax-input { block-size: var(--ax-size-hit-touch); } }
@media (max-width: 767px) { .ax-input { font-size: 16px; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; animation: none !important; }
}
```


## Axis_Build_Delivery_D06.md, lines 190–292

#### BC-9 · Design values (Pass 2)

**Source:** Axis UI Design Blueprint (19 November 2026, designed against Axis Blueprint v4.0). Read for this section: D05's DV-1 to DV-10 (its `tokens.css`, `base.css`, `binder.css` and `shell.css`). Not supplied: any font file and a repository. Spelling (DGAP-033, confirmed by D05 DV-1): token `ax.a.b` is the CSS custom property `--ax-a-b`; a component class is `ax-noun`, a variant `ax-noun--variant`, an element `ax-noun__part`. Each value is written once, here; Tasks cite the section number.

**9.1 Tokens the Tasks use.** Colour tokens belong to D05 (DCON-001): AXB-0039 AC3 reads `tokens.css` and fails when one of the three values differs. Values are Light / Dark / Sepia.

| Token | Light | Dark | Sepia |
|---|---|---|---|
| ax.color.surface.shell (the room) | #ECEBE6 | #0B0C0E | #D8CAAD |
| ax.color.surface.raised | #FCFCFA | #0E1012 | #F6EEDD |
| ax.color.border.hair | #D3D1CA | #26292D | #BFAF8F |
| ax.color.border.leaf | #A3A29C | #45494E | #968A6E |
| ax.color.text.primary (ink) | #1B1C1E | #D9D6CD | #2B2418 |
| ax.color.text.secondary | #4A4D52 | #A9A79F | #4F4636 |
| ax.color.presence (Lamp: caret) | #B26F06 | #F0B24A | #9A5C00 |
| ax.color.presence.tint (selection) | #F4DFB0 | #5A4520 | #E8C77A |
| ax.color.pencil.tint (selected row) | #DCE7F2 | #1B2733 | #C8D0D2 |
| ax.color.severity.break | #B42318 | #F2766B | #A31F14 |

Tokens D05 already declares and the Tasks use: ax.size.strip 48px and status-line 28px; ax.space.2 4px, 3 8px, 6 24px, 8 48px, 10 96px; ax.radius.0 0px and 1 3px; ax.z.shell 10; ax.dur.chip 180ms and hover 120ms; ax.ease.state cubic-bezier(0.4, 0, 0.2, 1); ax.opacity.disabled 0.4; derived tokens of the default block: ax.color.focus (text.primary), ax.tint.hover (6 % ink) and ax.tint.pressed (14 % ink); type steps caption, small and body (size, lh, tracking). D05 lacks two sizes, so `page.css` declares exactly these two in `:root`: `--ax-size-leaf-pad: 48px` and `--ax-size-banner: 40px`. A token declared in both files fails AC3. Breakpoint ax.bp.tablet is 768px (a max-width query uses 767px).

Focus: D05's `base.css` `:focus-visible` rule (2px solid ax.color.focus, offset 2px, gap shadow) covers every control; only the Binder row action overrides it, as D05's `.ax-binder-toggle` does (offset -2px, box-shadow none). Chrome buttons are D05's `ax-button` (32px, 44px on coarse pointers, radius 5px; primary Dark outline through `--ax-button-primary-*`; inert through the global `[aria-disabled="true"]` rule at 0.4).

**9.2 Page pairs (DCON-003).** Selected by the two data attributes on `.ax-leaf`; the ratio is the floor to one decimal that AC3 asserts.

| Profile | Theme | Paper | Ink | Ratio |
|---|---|---|---|---|
| literary | light | #F8F8F6 | #1E1F21 | 15.5 |
| literary | dark | #17181A | #D4D0C6 | 11.5 |
| literary | sepia | #EDE3CE | #382F24 | 10.3 |
| modern | light | #FCFCFD | #17191C | 17.2 |
| modern | dark | #0F1113 | #DDE0E3 | 14.3 |
| modern | sepia | #F0E6D6 | #33291F | 11.5 |
| warm | light | #FBF8F2 | #2A2622 | 14.2 |
| warm | dark | #1C1916 | #E0D6C6 | 12.2 |
| warm | sepia | #E9DCC1 | #2F261B | 10.9 |

**9.3 Profile type values (DCON-003).** Each `.ax-leaf[data-profile="..."]` block sets these custom properties.

| Property | literary | modern | warm |
|---|---|---|---|
| --ax-page-size | 19px | 17px | 19px |
| --ax-page-lh | 1.55 | 1.75 | 1.62 |
| --ax-page-weight | 400 | 400 | 400 |
| --ax-page-tracking | 0 | 0 | 0 |
| --ax-page-measure | 30em | 28em | 34em |
| --ax-page-indent | 1.4em | 0 | 0 |
| --ax-page-gap | 0 | 0.7em | 1em |
| --ax-page-break-space | 1.55em | 1.75em | 2.4em |
| --ax-page-family | "Newsreader", Georgia, serif | "Atkinson Hyperlegible", system-ui, sans-serif | "Literata", Georgia, serif |

Dark overrides (set in the `[data-theme="dark"]` pair block): literary lh 1.60, weight 380, tracking 0.01em; modern lh 1.80, tracking 0.01em; warm lh 1.67, weight 380. No `@font-face` and no font package (DF-52).

**9.4 Leaf and editor rules (`src/editor/editor.css`).** One declaration list per selector; nothing else is declared.

- `.ax-leaf`: position relative; box-sizing border-box; flex none; inline-size calc(var(--ax-page-measure) + 2 * var(--ax-size-leaf-pad)); padding-block-start var(--ax-space-10); padding-block-end 40vh; padding-inline var(--ax-size-leaf-pad); background-color var(--ax-page-paper); color var(--ax-page-ink); font-family var(--ax-page-family); font-size var(--ax-page-size); line-height var(--ax-page-lh); font-weight var(--ax-page-weight); letter-spacing var(--ax-page-tracking); border-radius var(--ax-radius-0).
- `.ax-leaf-edge`: position absolute; inset-block 0; inline-size 1px; background-color var(--ax-color-border-leaf). `.ax-leaf-edge--start`: inset-inline-start 0. `.ax-leaf-edge--end`: inset-inline-end 0.
- `.ax-column`: inline-size 100%.
- `.ax-page`: outline none; caret-color var(--ax-color-presence); font-variant-numeric lining-nums proportional-nums; hyphens none; overflow-wrap break-word; text-wrap pretty; hanging-punctuation first.
- `.ax-page > :first-child`: margin-block-start 0.
- `.ax-page [data-block="paragraph"]`: margin 0; white-space pre-wrap. `.ax-page [data-block="paragraph"] + [data-block="paragraph"]`: text-indent var(--ax-page-indent); margin-block-start var(--ax-page-gap).
- `.ax-page [data-block="heading"]`: font-size 1.75em; font-weight 500; letter-spacing -0.01em; line-height 1.25; text-wrap balance; margin-block calc(2.25em / 1.75).
- `.ax-page [data-block="scene_break"]`: border 0; padding 0; margin-inline auto; margin-block var(--ax-page-break-space); inline-size 14px; block-size 14px; background-color var(--ax-page-ink); opacity 0.55; mask and -webkit-mask: the asterism URL below, centre / 14px 14px, no-repeat.
- `.ax-leaf[data-profile="modern"] .ax-page [data-block="scene_break"]`: inline-size 28px; block-size 1px; mask none; -webkit-mask none.
- Asterism URL (three five-point stars in a triangle): url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 14 14'%3E%3Cg id='s'%3E%3Cpolygon points='7,0.4 7.75,2.56 10.04,2.61 8.22,4 8.88,6.19 7,4.88 5.12,6.19 5.78,4 3.96,2.61 6.25,2.56'/%3E%3C/g%3E%3Cuse href='%23s' x='-3.4' y='6.4'/%3E%3Cuse href='%23s' x='3.4' y='6.4'/%3E%3C/svg%3E").
- `.ax-page ::selection`: background-color var(--ax-color-presence-tint); color inherit.
- `.ax-page .ProseMirror-selectednode`: outline 2px solid var(--ax-color-focus); outline-offset 2px.
- `.ax-page[contenteditable="false"]`: caret-color transparent.
- `@media (max-width: 767px)`: `.ax-leaf` flex 1 1 auto, inline-size 100%, padding-inline var(--ax-space-6); `.ax-leaf-edge` display none.
- Forbidden in this file: box-shadow, transition, animation, border-left, border-right, border-inline-start, border-inline-end.

**9.5 Draft rules (`src/draft/draft.css`).**

- `.ax-text-region` (D05's room: its background, overflow-y and min-inline-size stay D05's): overflow-x hidden.
- `.ax-draft`: display flex; flex-direction column; min-block-size 100%.
- `.ax-draft-head`: position sticky; inset-block-start 0; z-index var(--ax-z-shell); background-color var(--ax-color-surface-shell).
- `.ax-draft-page`: display flex; flex 1 1 auto; justify-content center.
- `.ax-toolbar`: display flex; flex-wrap wrap; align-items center; justify-content flex-end; gap var(--ax-space-3); padding-block var(--ax-space-3); padding-inline var(--ax-space-6); min-block-size var(--ax-size-strip).
- `[data-part="version-chip"]`: margin-inline-end auto; box-sizing border-box; min-block-size 20px; padding-block 1px; padding-inline var(--ax-space-2); border 1px solid var(--ax-color-border-hair); border-radius var(--ax-radius-1); color var(--ax-color-text-secondary); font-size var(--ax-type-caption-size); line-height var(--ax-type-caption-lh); letter-spacing var(--ax-type-caption-tracking); overflow-wrap anywhere.
- `.ax-draft-status`: display flex; align-items center; margin 0; padding-inline var(--ax-space-6); min-block-size var(--ax-size-status-line); color var(--ax-color-text-secondary); font-size var(--ax-type-small-size); line-height var(--ax-type-small-lh).
- `[data-part="reading"]` (also class `ax-status`: D05's body size and ink) and `[data-part="read-failure"]`: margin-block-start var(--ax-space-8); margin-inline var(--ax-space-6). `[data-part="read-failure"]` also: color var(--ax-color-text-primary); font-size var(--ax-type-body-size); line-height var(--ax-type-body-lh); display flex; flex-direction column; align-items flex-start; gap var(--ax-space-3). `[data-part="reading"] + .ax-reading-rule` (D05's dashed rule): margin-block-start var(--ax-space-3); margin-inline var(--ax-space-6).
- `[data-part="send"]`: transition of background-color, border-color and color, each var(--ax-dur-chip) var(--ax-ease-state); inside `@media (prefers-reduced-motion: reduce)` transition none.
- `.ax-banner` (DCON-004): display flex; flex-wrap wrap; align-items center; gap var(--ax-space-3); box-sizing border-box; min-block-size var(--ax-size-banner); padding-block var(--ax-space-3); padding-inline var(--ax-space-6); background-color var(--ax-color-surface-raised); color var(--ax-color-text-primary); border-block-end 1px solid var(--ax-color-border-hair); font-size var(--ax-type-body-size); line-height var(--ax-type-body-lh). `.ax-banner > p`: margin 0. `.ax-banner__mark`: color var(--ax-color-severity-break); font-weight 600. This is the only rule that uses severity.break.
- Forbidden in this file: box-shadow, animation, border-left, border-right, a spinner, any other use of severity.break.

**9.6 Binder row rules (`src/binder/open.css`).**

- `.ax-binder-chapter` (D05's row: its grid, height and padding stay D05's): position relative.
- `[data-part="chapter-open"]`: position absolute; inset 0; margin 0; padding 0; border 0; border-radius 0; background-color transparent; color inherit; font inherit; cursor pointer; appearance none.
- `[data-part="chapter-open"]:hover:not([aria-disabled="true"]):not([aria-current="true"])`: background-color var(--ax-tint-hover).
- `[data-part="chapter-open"]:active:not([aria-disabled="true"]):not([aria-current="true"])`: background-color var(--ax-tint-pressed).
- `[data-part="chapter-open"]:focus-visible`: outline 2px solid var(--ax-color-focus); outline-offset -2px; box-shadow none.
- `[data-part="chapter-open"][aria-current="true"]`: background-color var(--ax-color-pencil-tint); opacity 1 (so the global inert rule never fades the open chapter).
- `[data-part="current-mark"]`: position absolute; inset-inline 0; inset-block-end 0; block-size 2px; background-color var(--ax-color-text-primary).
- `.ax-binder-chapter:has([data-part="chapter-open"][aria-current="true"]) .ax-binder-chapter-title`: font-weight 600.
- `.ax-binder-chapter:has([data-part="chapter-open"][aria-disabled="true"]:not([aria-current="true"]))`: opacity var(--ax-opacity-disabled).
- `[data-part="add-chapter"]`: margin var(--ax-space-3). `[data-part="add-failure"]`: margin var(--ax-space-3); font-size var(--ax-type-small-size); line-height var(--ax-type-small-lh); color var(--ax-color-text-primary).
- Forbidden in this file: transition, animation, border-left, border-right, and any box-shadow other than `none`.

**9.7 Copy and accessibility.** New developer copy: `draft.notSaved` = `Not saved`. No other copy changes; accessible names are the Pass 1 ones. `leaf-edge` and `current-mark` are `aria-hidden="true"`. Contrast floors asserted by tests: each page pair as in 9.2; severity.break on surface.raised and text.secondary on surface.shell at least 4.5 in all three themes. Touch targets: `ax-button` and the Binder row are 44px on coarse pointers through D05's base rules. Reduced motion: Send's transition is none. Forced-colours drawing is DF-57.

---


## Axis_Build_Delivery_D07.md, lines 195–248

#### BC-8 · Design values (Pass 2)

**Source:** Axis UI Design Blueprint (written 19 November 2026, designed against Axis Blueprint v4.0; 4,049 lines, no version number, DGAP-004). Read for this section: Design 1.2, 1.3, 2.2, 2.5, 3.2, 3.8, 4.1, 4.2, 4.4, 4.6, 5.1, 5.2, 5.6, 7.1, 7.2, 7.3, 8.1, 8.3, 9, and D06's BC-9 (its token spelling, `ax-banner` drawing, head, toolbar and status-line rules). Not supplied: a repository, D06's built stylesheets and any font file. Spelling (DGAP-033): token `ax.a.b` is the CSS custom property `--ax-a-b`; a component class is `ax-noun`, a variant `ax-noun--variant`, an element `ax-noun__part`. Each value is written once, here; Tasks cite the section number.

**8.1 Tokens the Pass 2 Tasks use.** Pass 2 declares no token: every one below is declared by D05 (DCON-001, `tokens.css`) or D06 (DCON-003, `page.css`); `ax.color.text.tertiary` is D05's (its Binder numeral draws in it, DGAP-006). Values are Light / Dark / Sepia.

| Token | Light | Dark | Sepia |
|---|---|---|---|
| ax.color.surface.shell (the room) | #ECEBE6 | #0B0C0E | #D8CAAD |
| ax.color.surface.raised | #FCFCFA | #0E1012 | #F6EEDD |
| ax.color.text.primary (ink) | #1B1C1E | #D9D6CD | #2B2418 |
| ax.color.text.tertiary | #62656A | #94938E | #594F3D |
| ax.color.severity.break | #B42318 | #F2766B | #A31F14 |

Other tokens used, with D06's BC-9 values: ax.space.2 4px and ax.space.3 8px; ax.radius.1 3px; ax.opacity.disabled 0.4; the type steps small (13 / 18) and body (14 / 20) as `--ax-type-small-size`, `--ax-type-small-lh`; the `ax-banner` drawing (DCON-004) and the `ax-button` drawing (DCON-001). The one literal value of this Pass is the dot's edge, 4px (Design 3.8 and 4.6: a 4 px dot).

**8.2 Autosave indicator rules (`src/draft/autosave.css`).** One declaration list per selector; nothing else is declared.

- `.ax-autosave`: display inline-flex; align-items center; gap var(--ax-space-2); margin 0; color var(--ax-color-text-primary); font-size var(--ax-type-small-size); line-height var(--ax-type-small-lh); overflow-wrap anywhere.
- `.ax-autosave__dot`: flex none; inline-size 4px; block-size 4px; border-radius var(--ax-radius-1); background-color var(--ax-color-text-tertiary).
- `.ax-draft[data-autosave="failed"] .ax-autosave__dot` and `.ax-draft[data-autosave="stopped"] .ax-autosave__dot` (one rule with two selectors): background-color var(--ax-color-severity-break). This is the only rule of the file that uses severity.break.
- Forbidden in this file: transition, animation, box-shadow, border-left, border-right, a spinner, any other use of severity.break.

**8.3 State to drawing.** The root `data-autosave` value (CON-049) decides the drawing; the element is always present, always `role="status"` and never focusable.

| data-autosave | Dot | Dot colour | Text in the element |
|---|---|---|---|
| idle | none | none | empty, no child |
| saved | none | none | empty, no child |
| pending | drawn | ax.color.text.tertiary | empty |
| saving | drawn | ax.color.text.tertiary | empty |
| failed | drawn | ax.color.severity.break | `The draft could not be saved.` (ink, small step) |
| stopped | drawn | ax.color.severity.break | empty (the conflict block, when drawn, carries the words) |

In the toolbar the children read, in order: the version chip (when drawn), the `autosave` element, Save, Send. The chip keeps D06's `margin-inline-end: auto` and the toolbar stays right-aligned, so the element growing or shrinking moves neither Save nor Send. The dot appears and disappears at once, with no transition.

**8.4 Conflict block (`src/draft/conflict.css`).**

- Structure: `div.ax-banner[data-part="conflict"][role="alert"]` (the D06 9.5 drawing: raised fill, 1px hair bottom rule, 14 / 20 ink, padding 8px 24px, gap 8px, wrapping, minimum height 40px) with no `ax-banner__mark` child; children in order: `p.ax-banner__lead` (`draft.conflict`), then three `button.ax-button.ax-button--secondary` (`reload-latest`, `keep-mine`, `conflict-copy`), then, when set, `p.ax-banner__note[data-part="reload-failure"][role="alert"]` (`draft.reloadFailed`).
- `.ax-banner__lead` and `.ax-banner__note` (one rule with two selectors): flex 1 1 100%.
- Forbidden in this file: box-shadow, transition, animation, border-left, border-right, a spinner, any use of severity.break.
- An inert choice takes D05's global drawing (`aria-disabled="true"`, opacity 0.4, focus kept); this file adds no rule for it.
- Order in the head: toolbar, status line, conflict block, write-failure block (DGAP-051); each block keeps its own hair bottom rule.

**8.5 Accessibility, responsive and motion values.**

- Contrast, floored to one decimal from the 8.1 hex values: ax.color.text.tertiary and ax.color.severity.break against ax.color.surface.shell at least 3 (graphics); ax.color.text.primary against ax.color.surface.shell at least 7 (the failure line) and against ax.color.surface.raised at least 7 (the conflict banner); in Light, Dark and Sepia.
- Announcements: the `autosave` element is a polite status region whose only text is the failed sentence, so only a failure speaks; the dot is `aria-hidden`; the conflict block and the `reload-failure` note are alerts (Pass 1); no element moves focus.
- Targets: `ax-button` is 32px and 44px on coarse pointers (D05 base rule); the dot is not a control.
- Responsive: no breakpoint rule is added; the toolbar, the lead sentence and the buttons wrap (D06 `.ax-toolbar` and `.ax-banner` wrap); the head stays sticky at every width; the leaf is full-bleed below 768px (D06 9.4).
- Motion: none in Pass 2 (neither file declares a transition or an animation); reduced motion changes nothing; D06's Send cross-fade is unaffected.
- Forced colours and high contrast: DF-57.
- Copy: no new copy. Every string is Pass 1's (`draft.autosaveFailed`, `draft.conflict`, `draft.reloadLatest`, `draft.keepMine`, `draft.copyChapter`, `draft.reloadFailed`); accessible names are Pass 1's; `autosave-dot` is `aria-hidden`.


## Axis_Build_Delivery_D11.md, lines 138–187

**BC-9 Design values (Pass 2).** Every token, size, colour, timing, breakpoint and one-off value that AXB-0081 uses is written here once; the Task cites the section number.

9.1 Source, files and tokens. Source: Axis UI Design Blueprint (written 19 November 2026, designed against Axis Blueprint v4.0; 4,049 lines, no version number, DGAP-004), the sections listed in 0.5. Not supplied: a repository, D05's `tokens.css` and `base.css`, the stylesheets of D06, D07 and D10, any font file. Spelling (DGAP-033): token `ax.a.b` is the CSS custom property `--ax-a-b`; a component class is `ax-noun`, a variant `ax-noun--variant`, an element `ax-noun__part`. Files: new `test/draft.style.test.tsx`; edited once more, the module that exports `Draft` (beside `src/draft/autosave.ts`), which imports `src/styles/binder-sync.css` by its relative path after its existing stylesheet imports, so that the rule of DCON-010 wins ties of equal specificity over any rule D06 declared for the chip. Pass 2 creates no stylesheet, declares no token, changes no behaviour, hook, state, string, request or server file, and edits no stylesheet, the Binder, History or the Shell.

Colours used (Design 2.2; D05's `ax.color` set; the hex values of D10 BC-8 8.1 plus the raised fill):

| Token | Light | Dark | Sepia |
|---|---|---|---|
| ax.color.text.secondary | #4A4D52 | #A9A79F | #4F4636 |
| ax.color.surface.shell (the room) | #ECEBE6 | #0B0C0E | #D8CAAD |
| ax.color.surface.raised | #FCFCFA | #0E1012 | #F6EEDD |

Rule used (DCON-010, restated and not edited): `.ax-binder__sync`: `box-sizing: border-box; max-inline-size: 100%; block-size: auto; min-block-size: 20px; white-space: normal; overflow-wrap: anywhere; text-align: start; color: var(--ax-color-text-secondary);`. The chip box itself (caption step 12 / 16, 1 px edge in border.hair, 3 px radius, no fill; Design 4.2) is D06's drawing of the Draft's chip and is not redeclared. One-off values: none; Pass 2 adds no literal.

9.2 Chip rule. The Draft's chip is drawn by the class `ax-binder__sync` added to the `version-chip` element, with every class it already has kept. Its words are the words of `syncChip` (BC-6 6.3): `Draft only`, `In Book, edited since upload`, `Being revised`, `Being revised, no changes yet`; none is shortened or reworded to fit. The Draft and the Binder draw the same chip, so a chapter shown in both reads alike whenever the served states agree.

9.3 State to drawing. Each Pass 1 state maps to one drawing; no state is added.

| Condition (Pass 1) | Drawing |
|---|---|
| served `sync` `in_book` | no `version-chip` element |
| `sync` absent and the loaded version id equals the served active id | no `version-chip` element (the D06 id rule) |
| `sync` absent and the ids differ | chip `In Book, edited since upload` (the D06 id rule) |
| `sync` absent and no active id | chip `Draft only` (the D06 id rule) |
| `draft_only` | chip `Draft only` |
| `edited` | chip `In Book, edited since upload` |
| `being_revised` with `same` true | chip `Being revised, no changes yet`, wrapping onto a second line when it does not fit, never truncated |
| `being_revised` with `same` false | chip `Being revised` |
| every chip | D06's caption box grown to its content, text in text.secondary; it appears, changes and leaves at once with no fade, and only when a served reply or a landed write changes it, never per keystroke |
| the Draft is `locked`, `saving`, `sending`, `checking`, `conflict` or `reloading` | the chip is drawn as in any other state; it is not dimmed or hidden |
| `reloading` (a reload in place) | nothing is drawn for it: the Draft root keeps the class names it has in `clean` or `unsaved`, the Editor stays on screen as D06 and D07 draw it, no reading line, sentence, spinner, tint or glyph is added, nothing moves, and focus is not moved; on success the Editor re-mounts at once with the served text |
| a reload that fails | exactly what D07 draws for `conflict`: the `conflict` block in the ink face of DCON-006 with its alert, `reload-failure` as an alert, and the stopped autosave dot of DCON-005; the text, the chip and the Draft root are unchanged |
| coarse pointer | the chip is not a control: no target, no focus stop, no hover tint; nothing changes |

9.4 Accessibility, responsive, motion and copy.

- Contrast, computed from relative luminance and floored to a whole number (the first row from Design 2.2's table, the second from the hex values of 9.1); the test asserts each pair at its floor or above in Light, Dark and Sepia:

| Pair | Floor | Light | Dark | Sepia |
|---|---|---|---|---|
| text.secondary on surface.shell (the chip when the toolbar sits on the room) | 4.5 | 7 | 8 | 5 |
| text.secondary on surface.raised (the chip when the toolbar sits on a raised fill) | 4.5 | 8 | 7 | 8 |

- The chip is plain text: no role, no live region, no tooltip, no accessible name beyond its words, and it is not a focus stop. Announcements stay Pass 1's: `conflict` and `reload-failure` are alerts as D07 draws them. No state is carried by colour alone: every chip carries its words.
- Focus: the global ring of DCON-001 and no outline rule; AXB-0081 moves no focus, and a reload in place moves none.
- Responsive: the Draft's toolbar rules are D06's and do not change. The chip shrinks inside the room the toolbar gives it (`max-inline-size: 100%` and `overflow-wrap: anywhere` let its minimum width fall below its text) and grows onto a second line instead of clipping. Nothing else changes with width.
- Motion: none. The chip, the reload and the Editor re-mount appear, change and leave at once, so reduced motion needs no rule.
- Forced colours: not handled (DF-57); the chip's hairline border and its text colour are not backgrounds and are not affected, the Draft's other backgrounds still are.
- Copy: no new string. Every word on screen is Pass 1's (BC-6 6.3), unchanged.


## Axis_Build_Delivery_D18.txt, lines 322–380

### Build context

BC1 · Data already served. The trusted development identity is X-Axis-User. Use existing React/TypeScript, ProseMirror, Fastify, pg and Vitest packages. All client paths below are resource paths before CON-094 adds the configured origin or /api. In the ready Binder, GET /books/{id}/chapters yields {chapters:[{id,book_id,order_key,title,word_count,version_id,active_version_id,sync}]}. List order is authoritative; no client sort. sync={state,same} under CON-061; older fixtures can omit sync. Book status comes from tree.books[].status. Per CON-036 a first read shows the existing reading state, failure the existing read-failure with Try again, an empty list the existing add-first-scene action. A silent refresh retains existing rows. 401 auth_required, 404 not_found, 500 internal, network and unreadable use the existing list failure path. Row name is “Chapter N” for null/empty title and “Chapter N: title” otherwise. Use pbTree, pbItem, pbList and mockApi from the existing suites; override IDs in the D18 fixture as follows. One expanded drafting Book bk_000000000001 owned by usr_aa. Served order B then A, chapters ch_00000000000b and ch_00000000000a, with keys 0000001000 and 0000002000. B has title null. A has title null, one word, latest=active V=ver_00000000000a, working bytes “River.”, one paragraph and one scene with pov=“Mara”, time_mode=linear and other hints null. A's stored title and its null title agree. B’s active/latest id is ver_00000000000b, with raw text “Brook.” and default hints. For A's server fixture insert a head at base V, revision 1 and content “River.” before the first press. Each chip is {state:in_book,same:true}. The row-name fixtures are Chapter 1 and Chapter 2. Open A. V2 denotes the server-generated next version, never a prescribed production ID. Use usr_bb as a different owner.

BC2 · Guarded mutation. POST /chapters/{id}/pull-back accepts absent body or JSON with exactly one required property expected_active_version_id matching ^ver_[0-9a-f]{12}$, no null, no coercion; no explicit null body. Use the existing 1048576-byte limit and schema renderer. Absent body has no Content-Type. Guarded JSON uses application/json. Identity first (401 auth_required), malformed body/schema (400 validation_failed), unsupported type (415 unsupported_media_type) and oversize body (413 payload_too_large) via the existing parser/envelope; apply CON-060's 404 chapter-id/ownership and router-length rules. After ownership: released → 409 pull_back_conflict/released_book; no active → 409 not_in_book; supplied expected id differs → 409 pull_back_conflict/active_changed; existing mark names current active → 200 replay. Otherwise compare effective working text (head.content if present, else latest.content) and active.content byte for byte, plus latest.hints_hash and active.hints_hash for equality. The mutable head represents text only. A mismatch → 409 pull_back_conflict/base_choice_required. No text normalization, no inferred base, no automatic head deletion on refusal. A missing referenced latest/active version is a storage inconsistency → 500 internal. For pull_back_conflict, message is “Pull back requires a different action”, details exactly {reason:<one of the three strings>}. The 409 not_in_book message and details remain “Chapter has no Book version”, null. Auth errors expose no manuscript or chapter existence. Compare database text in binary UTF-8 (convert_to); hashes use stored normalized hint hashes. Successful first press writes exactly one inert chapter_versions row plus ordinary intake and its ledger row and one current mark. Compare counts for ledger, chapter_versions, chapter_active, chapter_drafts, chapter_pullbacks and named_cuts; Reading inputs, jobs and Fold invalidation also stay untouched. 200 JSON exactly {chapter:{id,book_id,order_key},active_version_id}; IDs follow existing prefix rules, order_key ten decimal digits, all required non-null strings. Authorization and state come from the server even if UI state is stale.

BC2 test denial matrix: exercise missing identity, other owner, unknown ID, malformed guarded body (extra key, null value, malformed id), malformed JSON, text/plain, oversized JSON, released Book, owner with no active version, a valid stale expected ID, unequal raw bytes with identical folded hash, and identical text with unequal stored hints. Assert the status/code/details above or the corresponding unchanged CON-005 parser/ownership response; foreign and missing IDs return identical 404. Use fresh independent state for each case. In the two-connection AC use separate PostgreSQL clients, explicitly acquire and hold the Series lock in the first transaction, queue the other request, then release the first; reverse acquisition order for the autosave case. Fixture-only injected triggers live in the dedicated test database and are cleaned up after the test.

BC3 · Focus and selection. Use data-part=chapter-menu-trigger and chapter-menu, aria-haspopup=menu and aria-expanded on the trigger; menuitem labels “Open chapter” and “Pull back to Draft”. Only open-button ArrowUp/Down and the explicit context keys are intercepted outside the menu; all modifiers excluded except the required Shift on Shift+F10. Space/Enter use native button activation exactly once. Right-clicking row controls targets that row without performing the control’s primary action. At most one menu across the Binder. Escape focuses that row’s chapter-open; Tab/Shift+Tab close and continue to the next/previous normal tab stop from the trigger in document order, without trapping focus. Outside pointer press dismisses without stealing the destination’s focus. Collapse or deletion removes the menu; if removed UI owned focus, use the surviving selected chapter-open, else the Book's book-toggle, else the Binder door. When a selected chapter changes and focus is on its open button, expose its existing row name as the accessible label; do not give the date, count or sync chip an interactive role. Every real mouse/keyboard command is owned by its row id even after an in-place reorder. A newer target supersedes the previous menu without intermediate focus restoration. Current-row Open chapter is inert. Focus and arrows remain available under the Draft lock. Only an enabled Open chapter action (or existing row click) navigates. Following a menu command that navigates, use the normal chapter-open focus behaviour; never force focus back from the new Draft. Menu interaction is in memory and creates no HTTP request until a command acts.

BC4 · Settle once. Display the existing p[data-part=pull-back-failure][role=status] with the action’s local copy. Known 409 pull_back_conflict/base_choice_required → “Your draft and Book version differ. Both have been kept.”; released_book → “This Book is released. Its chapter has not been changed.”; active_changed → “The Book version changed. Check the chapter before trying again.” All other failures → CON-062’s “The chapter could not be pulled back.” Codes 400 validation_failed, 401 auth_required, 404 not_found, 409 not_in_book or pull_back_conflict, 413 payload_too_large and 415 unsupported_media_type are definite refusals. 500 internal, unreadable, network and unexpected statuses have uncertain outcomes. Settle a rejected call through GET /books/{bookId}/chapters exactly once; no loop, no timer. A successful response is usable when chapters is an array of structurally valid BC1 items with unique chapter IDs in this Book; absent legacy sync cannot prove landing. Match all three: acted-on chapter.id, active_version_id captured on press, sync.state=being_revised. For uncertain outcomes a matching witness emits once; any other usable list (including empty) emits nothing and releases the guard. Discard obsolete list generations. While evidence is unavailable expose an enabled “Check again” button beside the local status on the originating expanded Book; keep the guard across collapse, mount it on re-expansion, and transfer no focus on a background resolution except to chapter-open if that control was removed while focused. Each explicit press makes only one GET, stays focusable and inert in flight, and applies the same evidence rule. Clear status on confirmed landing or on the next accepted activation; otherwise retain it while that BookGroup is visible. On success a prior focused inline action that disappears uses CON-043’s chapter-open fallback. Only navigate to a different acted-on chapter if the same Book remains expanded, the latest Draft is unlocked, and the writer has not opened another chapter or selected another menu target since the press. Never put manuscript, IDs or error codes in writer-facing copy.

BC5 · Existing Draft and History. GET /chapters/{id}/working-state (CON-047) returns 200 {chapter,version,active_version_id,blocks,scenes,draft,sync} from one owner-scoped read-only repeatable-read snapshot; version is null or contains id,content and the inherited VersionRow fields, and a present draft must belong to that version. Null draft means revision zero. GET /chapters/{id}/draft?view=sync 200 {sync:{state,same}} is the independent existing chip read, not a manuscript read. CON-068 defers this read during an ordinary Draft operation. The full working-state reply must pass validation.ts and match current chapter.id and Book; any invalidity discards the check. Metadata checks require exactly the same mounted EditorView, document, confirmed raw bytes, token and generation at every continuation, even if the editor later returns to clean. Advance the local check generation on every docChanged transaction and on ordinary operation start; a new notice never cancels an ordinary writer action. Do not adopt version text from this read. 401 auth_required, 404 not_found, 500 internal, network and unreadable are silent background failures: preserve prior editor and base. A stale subsequent PUT /chapters/{id}/draft returns CON-046 409 conflict(reason version or revision); D07 keeps the editor contents and offers “Reload the latest version” and “Keep mine as a new version”. GET /chapters/{id}/history returns versions[].id/source/at, active_version_id and inherited snapshot metadata. A new chapter.pull_back entry has source draft_edit (existing History word “Saved”), is unnamed and ineligible for the D13 name action because its ledger op is not chapter.version.append. The active mark stays on V. A mounted History surface follows its normal refresh and read-failure handling.

BC6 · Proof transport. In an isolated client fixture provide pre-press list A at V; on the first POST for A/V record a single simulated committed result matching AXB-0129 AC1 (version V2, mark V, active V); reject that fetch with the existing network error. Serve the subsequent list from that recorded result: A.version_id=V2, A.active_version_id=V, A.sync={state:'being_revised',same:true}. Serve the full Draft metadata and projected chip from the same fixture. Keep History closed for this probe. Count the failed POST, settle GET, landed callback, chapter-open calls, active element and manuscript separately. Fixture results do not stand in for the server transaction tests.

### Design values

Design values for the Surface and Design Tasks of D18 Pass 2. Source: Axis UI Design Blueprint (4,049 lines, written 19 November 2026). Each value is written once here and the Tasks cite it by name. D18 adds no token to the token set (DCON-001). Every token below is read as the custom property named by its dotted name with each dot replaced by a hyphen and the prefix --, so ax.color.text.primary is var(--ax-color-text-primary); tokens.css was not supplied, so AXB-0135 AC2 fails first if a name differs. Values marked literal are fixed by the Design Blueprint and carried by no token. New stylesheets contain no hexadecimal colour: the hex below feeds only the contrast calculations of AXB-0135 AC3 and AXB-0136 AC2.

DV-1 Colour tokens (Light / Dark / Sepia):

| Token | Role here | Light | Dark | Sepia |
| --- | --- | --- | --- | --- |
| ax.color.surface.shell | the room: Binder fill, Check again strip | #ECEBE6 | #0B0C0E | #D8CAAD |
| ax.color.surface.raised | menu fill | #FCFCFA | #0E1012 | #F6EEDD |
| ax.color.border.control | menu border | #7E8186 | #72757A | #7A6D55 |
| ax.color.text.primary | item text, selected rule, tints | #1B1C1E | #D9D6CD | #2B2418 |
| ax.color.text.secondary | secondary text on the selected row | #4A4D52 | #A9A79F | #4F4636 |
| ax.color.text.tertiary | trigger glyph | #62656A | #94938E | #594F3D |
| ax.color.pencil.tint | selected row fill | #DCE7F2 | #1B2733 | #C8D0D2 |
| ax.color.focus | focus ring, equal to ax.color.text.primary | ink | ink | ink |

Other tokens read: ax.shadow.popover (0 6px 20px -6px at 22%, 55% in Dark), ax.z.popover (40), ax.radius.2 (5 px), ax.radius.3 (8 px), ax.space.2 (4 px), ax.space.3 (8 px), ax.space.4 (12 px), ax.size.popover (320 px), ax.size.row (32 px), ax.size.hit.min (24 px), ax.size.hit.touch (44 px), ax.size.binder.rail (56 px). Tints are written as color-mix(in srgb, var(--ax-color-text-primary) P%, FILL) with P = 6 (hover), 14 (pressed) and 40 (inert, over the control's own fill); FILL is transparent for the items and ax.color.surface.shell for the Check again strip.

DV-2 Type (chrome face inherited, 1 rem = 16 px): ax-body is font-size 0.875rem, line-height 1.25rem, weight 400 (items). ax-label is font-size 0.875rem, line-height 1.25rem, weight 600 (Check again). Under max-width 767px both lift to 0.9375rem and 1.375rem (the Design Blueprint's phone body, 15 / 22).

DV-3 Selection, in client/src/styles/binder-menu.css: .ax-binder__selectable has position relative. .ax-binder__selectable[data-selected="true"] has background-color var(--ax-color-pencil-tint) and no other change; hover adds nothing. .ax-binder__selected-rule has position absolute, inset-inline 0, inset-block-end 0, block-size 2px (literal), background-color var(--ax-color-text-primary), pointer-events none; it is a real span, never a border, shadow or pseudo-element. Selection is never the current-chapter mark: that is the Lamp tick, DF-72.

DV-4 Trigger, in binder-menu.css: .ax-binder__menu-trigger has flex none, box-sizing border-box, inline-size var(--ax-size-hit-min), block-size var(--ax-size-row), min-inline-size 0, padding 0, display inline-flex, align-items center, justify-content center, border-radius var(--ax-radius-2), color var(--ax-color-text-tertiary). While aria-expanded="true" its background-color is the 6% tint. Inside @media (hover: hover) and (pointer: fine) it has opacity 0 at rest and opacity 1 when the row is :hover, when the row has :focus-within, when the row has data-selected="true", and while aria-expanded="true"; on every other pointer it is always drawn. Hover, pressed and focus are those of ax-button--quiet and the DCON-001 focus ring, unchanged.

DV-5 Menu, in binder-menu.css: .ax-binder__menu has position absolute, inset-block-start 100%, inset-inline-end var(--ax-space-3), z-index var(--ax-z-popover), display flex, flex-direction column, box-sizing border-box, padding var(--ax-space-2), inline-size max-content, min-inline-size min(200px, calc(100% - 2 * var(--ax-space-3))), max-inline-size min(var(--ax-size-popover), calc(100% - 2 * var(--ax-space-3))), background-color var(--ax-color-surface-raised), border 1px solid var(--ax-color-border-control), border-radius var(--ax-radius-3), box-shadow var(--ax-shadow-popover). The 200px is literal. No scrim, arrow, separator, section label or keycap column.

DV-6 Menu item, in binder-menu.css: .ax-binder__menu-item has display flex, align-items center, box-sizing border-box, inline-size 100%, min-block-size var(--ax-size-row), padding 0 var(--ax-space-4), border 0, border-radius var(--ax-radius-2), background-color transparent, color var(--ax-color-text-primary), font inherit, then the ax-body values of DV-2, text-align start, cursor pointer. Inside @media (hover: hover) the hover state on an item that is not aria-disabled has the 6% tint; the :active state on an item that is not aria-disabled has the 14% tint (no motion, no scale). The :focus state (not :focus-visible) has outline 2px solid var(--ax-color-focus) and outline-offset -2px. The inert state [aria-disabled="true"] has color set to the 40% blend over var(--ax-color-surface-raised) and cursor default, with no hover or pressed tint; the focus ring is never dimmed.

DV-7 Check again strip, in client/src/styles/binder-pullback-check.css: .ax-binder__pullback-failure--unsettled changes only inset-block-end to var(--ax-size-row); every DCON-010 value of the status stays. .ax-binder__pullback-check has position sticky, inset-block-end 0, display flex, align-items center, box-sizing border-box, inline-size 100%, block-size var(--ax-size-row), padding-block 0, padding-inline-start var(--ax-size-binder-rail), padding-inline-end var(--ax-space-4), border 0, border-radius 0, background-color var(--ax-color-surface-shell), color var(--ax-color-text-primary), font inherit, then the ax-label values of DV-2, text-align start, cursor pointer. Inside @media (hover: hover) its hover state (not aria-disabled) has background-color color-mix(in srgb, var(--ax-color-text-primary) 6%, var(--ax-color-surface-shell)); its :active state (not aria-disabled) the same at 14%; its :focus state outline 2px solid var(--ax-color-focus) with outline-offset -2px. Its inert state [aria-disabled="true"] (in flight) has color set to the 40% blend over var(--ax-color-surface-shell) and cursor default, no hover or pressed tint, ring undimmed.

DV-8 Coarse pointers and narrow widths: inside @media (pointer: coarse) the trigger has inline-size and block-size var(--ax-size-hit-touch), every .ax-binder__menu-item has min-block-size var(--ax-size-hit-touch), .ax-binder__pullback-check has block-size var(--ax-size-hit-touch) and .ax-binder__pullback-failure--unsettled has inset-block-end var(--ax-size-hit-touch). Inside @media (max-width: 767px) items and the Check again strip take the lifted type of DV-2. The shell below 1024 px (overlay Binder, sheets, gestures) is not drawn here (DF-54).

DV-9 Glyph OverflowGlyph in client/src/glyphs.tsx: an svg of width 16 and height 16, viewBox 0 0 20 20, fill currentColor, aria-hidden true, focusable false, holding three rect elements of width 2 and height 2 at (3, 9), (9, 9) and (15, 9). No stroke. The set of existing glyph exports (DCON-002) is unchanged.

DV-10 Motion: none. The new stylesheets contain no transition, animation, @keyframes, transform or filter; the menu, the selected rule, the trigger and the strip appear and leave at once; there is nothing to reduce under prefers-reduced-motion. Popover arrival and exit motion is DF-136.

DV-11 Contrast floors, computed from the hex of DV-1 by the sRGB relative-luminance formula in all three themes and rounded down (a tint is the component-wise sRGB interpolation of color-mix in srgb): ax.color.text.primary on ax.color.surface.raised at least 7:1; on ax.color.pencil.tint at least 7:1; on ax.color.surface.shell at least 7:1; on each 6% and 14% tint of its own fill at least 4.5:1; ax.color.text.secondary on ax.color.pencil.tint at least 4.5:1 (Design Blueprint 2.2 table: 6.7, 6.2, 5.9); ax.color.text.tertiary on ax.color.pencil.tint at least 4.5:1 (4.6, 4.9, 5.1) and on ax.color.surface.shell at least 4.5:1 (4.9, 6.3, 4.9); ax.color.border.control on ax.color.surface.raised at least 3:1 (3.8, 4.1, 4.3); the focus ring (ax.color.focus) on raised, pencil.tint and shell at least 3:1. The inert 40% blend is exempt from the text floor, as the Design Blueprint exempts disabled controls (4.1).

DV-12 Accessibility values and copy: the trigger's accessible name is 'Chapter menu for ' plus the row name; the menu has role menu and the same label; commands have role menuitem and keep their roving tabindex; the selected rule is aria-hidden; the menu and strip add no live region (the status keeps role status from CON-043). Targets: trigger 24 by 32 px on fine pointers (floor 24), 44 by 44 on coarse; items and Check again 32 px, 44 px on coarse. Copy is only the bound strings: 'Chapter menu for ', 'Open chapter', 'Pull back to Draft', 'Pulling back...', 'Check again' and the four BC4 sentences. No other word is drawn.

DV-13 Files and order: client/src/styles/binder-menu.css (AXB-0135), client/src/styles/binder-pullback-check.css (AXB-0136), tests client/test/binder-menu.design.test.ts and client/test/binder-pullback-check.design.test.ts. The module that exports Binder imports binder-sync.css, then binder-menu.css, then binder-pullback-check.css, after its existing imports.

