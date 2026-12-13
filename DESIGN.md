# DESIGN.md — Starlight Web Lab

The design system behind [starlightweblab.com](https://starlightweblab.com/): the root site for four
free browser tools — freight class from density, US import landed cost, JSON-LD for AI search, and a
local image converter.

`styles.css` is the whole system in one file (no build step). This document is the source of truth; if a
rule here is not in the CSS, the CSS is wrong.

**Tone.** A lab index, not a startup landing page. The product is a set of precise numbers and the files
people are told to upload, so the page has to look like somebody who checks their own figures: navy surfaces, one teal accent, real copy, no
illustration and no stock photography.

**Relation to the tools.** The three calculator subdomains each own a personality — Freight Class Lab (navy/teal),
Tariff Desk (paper/red) and Starlight SEO Lab (navy/teal). The hub is the neutral parent: it takes the
navy/teal token set from the tools so the family reads as one lab, and adds nothing louder than a card
border.

---

## 1. Tokens

### L0 · Raw palette

| Token | Value | Use |
| --- | --- | --- |
| `--navy-950` | `#040E1C` | footer floor |
| `--navy-900` | `#061122` | canvas bottom |
| `--navy-800` | `#0B1E3A` | canvas top |
| `--navy-700` | `#102A4C` | card surface |
| `--navy-600` | `#16345C` | hairlines inside cards |
| `--teal-300` | `#7FE9DE` | marks, focus ring |
| `--teal-400` | `#35DACB` | link hover, button top |
| `--teal-500` | `#20C7B8` | the only accent |
| `--ink-100` | `#E8F0F8` | primary text |
| `--ink-200` | `#C3D3E4` | body text |
| `--ink-300` | `#93A9C2` | muted text, labels |
| `--ink-400` | `#6C8098` | disabled |

### L1 · Semantic roles

`--color-canvas`, `--color-canvas-deep`, `--color-surface`, `--color-surface-sunken`,
`--color-surface-raised`, `--color-glass`, `--color-text`, `--color-text-secondary`,
`--color-text-muted`, `--color-accent`, `--color-accent-hover`, `--color-accent-soft`,
`--color-accent-line`, `--color-border`, `--color-border-strong`, `--color-on-accent`.

Components read only this layer.

### L2 · Type scale (6 steps)

`--type-xs` 0.76rem (kickers, hosts) · `--type-sm` 0.86rem (body in cards, nav) · `--type-md` 1rem ·
`--type-lg` 1.18rem (card headings) · `--type-xl` `clamp(1.32rem, 2.2vw, 1.7rem)` (section headings) ·
`--type-2xl` `clamp(2rem, 4.4vw, 3.05rem)` (the one H1).

`--tracking-display: -0.022em` on headings, `--tracking-caps: 0.08em` on uppercase labels, body leading
1.6. Domain names and `rel` values are set in `--mono`; everything else in `--sans`.

### L3 · Shape (6 steps)

`--rad-xs` 4 · `--rad-sm` 6 · `--rad-md` 8 · `--rad-lg` 12 · `--rad-xl` 16 · `--rad-pill` 9999.
Cards are 16, panels 12–16, buttons and the eyebrow are pills. Nothing is square.

### L4 · Elevation (3 used)

`--elev-1` inputs · `--elev-2` cards · `--elev-3` card hover. Depth is a shadow plus a top-edge
gradient bar on cards, never a heavier border.

---

## 2. Surface and texture

Three fixed layers sit behind every page, `pointer-events: none`, `z-index: -1`:

1. **Aurora** — two large teal radial fields drifting on a 64s alternate loop; only `transform` animates.
2. **Grid** — a 24px lattice, masked out by ~55% of the viewport so the hero has structure and the
   reading area stays clean.
3. **Grain** — an SVG `feTurbulence` data URI, which stops the navy gradient banding on 6-bit panels.

The header is glass (`rgba(6,17,34,.72)` + 14px blur + saturate 150%) with a 1px hairline instead of a
shadow, because the page behind it is dense.

`prefers-reduced-motion: reduce` stops the aurora and smooth scrolling.

---

## 3. Components

### Header
Sticky, 62px. Brand = mark (28px rounded square) + wordmark + a 0.76rem uppercase `FREE CALCULATORS`
line. Nav is 0.86rem, muted until hover; under 620px `Pricing`, `How they work` and `About` drop
(`hide-sm`) and only Tools / Contact remain.

### Hero
Eyebrow pill (teal on 12% teal, 1px 42% teal border), H1 at `--type-2xl`, max 19ch, one sentence in
teal (`<em>`), a 62ch lede, then a wrapping fact row whose bullets are 6px teal dots.

### Availability row (`.avail-cta` + `.avail-note`)
On a product page where the thing has to be installed, the hero ends with one primary pill
(`.btn`, the store install) and one quiet underlined link (`.avail-alt`, the optional Pro key)
in a wrapping flex row, followed by `.avail-note`: a 3px teal rule and one 0.76rem sentence
saying where it is published, the version and the price of the paid switch. It states the
status once and plainly; no countdown and no "coming soon".

### Tool card (`.tool`)
A surface card with a 3px teal top bar at 65% opacity that goes to 100% on hover. Contents in order:
kicker (uppercase, teal), H3 with the tool's own name as the link, one paragraph of what it does for
whom, three capability bullets with `▸` markers, then a `margin-top: auto` footer row split between the
subdomain in mono and `Open →`. The footer row is what makes a grid of unequal paragraphs still align.

Cards are `<article>`, the link is the H3 anchor, and the whole card is not clickable — one link per card
keeps the tab order honest. With four tools the grid is 2×2 above 700px, so the fourth card is not an
orphan on its own row, and one column below it.

### Principle block (`.principle`)
Raised surface at 55% opacity, 12px radius, no accent. Three of them in an auto-fit grid: how it is
built, not what it costs.

### Pricing ladder (`.ladder` / `.rung`)
The one place a number is written down. Three rungs in a 3-up grid (1-up under 820px), each a
raised surface at the principle's fill, one mono kicker for the step and the price, then prose.
No badge, no countdown, no strike-through: the free tool stays free, and the paid material is
stated as separate and optional. The step-3 price is "from $45", which is the live Fiverr entry
tier; if that tier moves, this line moves with it.

### About + contact (`.split`)
1.55fr prose beside a 1fr panel. The panel is sunken (`rgba(6,17,34,.72)`) with a `dl` of Email /
Corrections / Reply time / Code and a teal pill button. On <=820px the panel stacks under the prose.

### Footer
Hairline top, 0.86rem brand line, a single wrapping link row, then `.footer-note` in 0.76rem carrying
the affiliate disclosure. The disclosure is on every page, in the footer, once.

---

## 4. Content rules

- Every claim about a tool must be checkable on that tool's own page (rates, scale version, crawler count).
- Numbers carry their effective date ("NMFC scale effective 19 July 2025").
- No prices, star ratings or rankings for third-party tools; a card says why the tool is relevant, once.
  Our own material may carry a price, and only in the pricing ladder, never as a badge on a tool card.
- Affiliate links: `rel="sponsored noopener noreferrer" target="_blank"`, and the disclosure line stays.
- Korean and English are both acceptable to support; the pages themselves are English (`lang="en"`).

## 5. Accessibility

Skip link, visible 2px `--teal-300` focus ring at 2px offset, 4.5:1 or better for all body text on
navy (`#C3D3E4` on `#0B1E3A` ≈ 9:1), semantic landmarks (`header`/`nav`/`main`/`footer`), one H1 per page,
and no motion that cannot be switched off.
