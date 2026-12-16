# UtaBox UI — music.apple.com design system

Source of truth: `/Users/zhexuanzheng/design-extract-output/music-apple-com-AGENT.md`,
`music-apple-com-DESIGN.md`, `music-apple-com-design-language.md` (extracted 2026-12-15).
Tokens live in `web/src/index.css`. Read this file before touching a page.

## The system

| Role | Token | Value | Use |
|---|---|---|---|
| Page canvas | `bg-paper` | `#ffffff` | every page background |
| Raised surface | `bg-paper-2` | `#f5f5f7` | cards, grouped settings, wells |
| Quiet surface | `bg-paper-3` | `#f6f6f6` | secondary fills |
| Hairline | `border-line` | `#eaeaea` | default card border |
| Strong hairline | `border-line-strong` | `#d9d9d9` | inputs, emphasised pills |
| Primary text | `text-ink` | `#000000` | headings + body |
| Secondary text | `text-ink-2` | `#282828` | labels, supporting copy |
| Muted text | `text-ink-3` | `#575757` | meta, 7.5:1 on white |
| Placeholder only | `text-ink-4` | `#828282` | placeholders / disabled |
| Accent | `bg-accent` / `text-accent` / `border-accent` | `#a31e11` | the one action colour |
| Accent hover | `bg-accent-strong` | `#801c12` | hover / active for accent buttons |
| Accent soft | `bg-accent-soft` | `#ffcebd` | selected pills, tints |
| Accent wash | `bg-accent-wash` | `#ffdccd` | selected card tint, error surface |
| Success | `bg-sage` | `#a2c0a4` | connected dot / success chip, **text must be `text-ink`** |
| Warning | `text-warn` / `bg-warn-wash` | `#875136` / `#ffecda` | warnings |
| Dark stage | `bg-night`, `bg-night-2`, `bg-night-3` | `#1f1f1f`, `#282828`, `#393939` | TV player overlays only |
| Accent on dark | `text-accent-bright` | `#ff9a87` | accent text over `bg-night*` only |
| Accent on dark (light) | `text-accent-bright-2` | `#ffb9a7` | largest accent type over night only |

No new hex values. If a shade between two colours is truly needed, use one of the
extracted ramp tokens above. **No gradients** (the extraction has zero). No emerald,
amber, rose, sky, violet or other Tailwind palettes: map success → sage, warning →
warn, error → accent family.

## Shape, elevation, type

- Radii only: `rounded-chip` 3px, `rounded-control` 7px, `rounded-card` 10px,
  `rounded-pill` 50px, `rounded-full`. Replace every `rounded-xl` / `rounded-2xl` /
  `rounded-3xl` with `rounded-card` (containers/avatars) or `rounded-control`
  (buttons/inputs) or `rounded-pill` (chips) or `rounded-full` (dots/pills).
- Elevation & glass: **Two-layer Liquid Glass model** — floating chrome and overlays
  (`AppHeader`, `BottomNav`, sticky search/tab pills, `QueueDrawer`/`SoloDrawer`/modals,
  and `/tv` HUD) use `.glass-bar`, `.glass-pill`, `.glass-light`, or `.glass-dark`
  (translucent blur + saturation + `1px` specular top-rim highlight + neutral `--shadow-soft`),
  with automatic fallbacks under `prefers-reduced-transparency`. Content surfaces
  (song rows, library lists, settings wells) stay flat and crisp on `bg-paper` /
  `bg-paper-2` with `1px` `border-line` or `shadow-soft`. Never use `shadow-lg`/`xl`/`2xl`
  or colored glow shadows.
- Type: page title 28–34px, weight 700, line-height 1.2, tracking tight (use
  `text-[28px] sm:text-[34px] font-bold leading-[1.15] tracking-[-0.02em]`).
  Section heading 17px / 600–700. Body 14px. Labels 13px. Small meta 12px.
  Micro labels never below 11px and never lighter than `text-ink-3`.
  Use `font-semibold` / `font-bold`; the extracted weights are 400 / 600 / 700.
  Japanese lyric fonts are separate (leave `karaoke-font-*` classes alone).
- Spacing: stick to the 4px Tailwind grid (Tailwind 1/2/3/4/5 = 4/8/12/16/20px), which
  matches the extracted scale. Prefer 12/16/20/24/32 over 10/14 random values. Card
  padding p-4 (16px) or p-5 (20px); gaps 2–4.
- Motion: 100 / 200 / 300ms with `ease-out` (the token `ease-brand` exists too).
  Keep hover → 2px / tiny translate, press → scale .98; put transitions on the state.
  Everything must keep working under `prefers-reduced-motion`.
- Voice: friendly, you-only, sentence case headings (`Your library`, not `Song Library`).
  Buttons say what they do (`Queue`, `Play next`, `Open TV player`). No exclamation
  marks in success text (change `Added to queue!` to `Added to queue`).
- Accessibility: never put white text on accent unless contrast ≥4.5 — white on
  #a31e11 is 7.63:1 ✓. Never put `text-accent` at small size on `bg-accent-soft` unless
  it reads; use ink on soft tints. Keep all aria-labels, focus-visible rings,
  semantic elements and button types. Use `cursor-pointer` for new interactive bits only.
- Icons: keep (lucide-react is fine); stroke width ~1.75; decorative icons `aria-hidden`.

## Dark → light migration map (light pages only)

| Old dark utility | New |
|---|---|
| `bg-[#0b0b0c]` (page) | `bg-paper` |
| `bg-[#151517]/…` (card) | `bg-paper-2` (or remove if `.card` used) |
| `bg-[#0b0b0c]/…` (inner well) | `bg-white` |
| `bg-slate-900` / `bg-slate-800` | `bg-paper-2` / `bg-line` |
| `border-white/10` `border-white/15` | `border-line` |
| `border-white/20` `border-white/30` | `border-line-strong` |
| `text-white` `text-slate-100` `text-slate-200` | `text-ink` |
| `text-slate-300` | `text-ink-2` |
| `text-slate-400` `text-slate-500` | `text-ink-3` (placeholders may be ink-4) |
| `text-slate-950` on `bg-accent` | `text-white` (keeps accent button labels light) |
| `bg-white/5` hovered items | `bg-paper-3` / `hover:bg-paper-3` |
| `bg-white/10` | `bg-line` |
| `bg-white/15` `bg-white/20` `bg-white/25` | `bg-line-strong` |
| `text-emerald-300/400` | success → `text-ink` with `bg-sage` chip (or `text-ink` + sage dot) |
| `border-emerald-400/30` `bg-emerald-400/15` `bg-emerald-400/10` | `border-sage bg-sage` |
| `text-amber-300` `border-amber-400/30` `bg-amber-400/15` | `text-warn` `border-warn/30 bg-warn-wash` |
| `text-rose-200/300/400` `rose-500` backgrounds | accent family: `text-accent`, `bg-accent-wash`, `border-accent/30` |
| `text-rose-100` | `text-ink` |
| radial-gradient glow divs | delete |

Then restyle the *shape* too: widen the phone-only pages to a proper desktop layout
(`max-w-3xl` / `max-w-5xl`), group content in white/raised cards with 1px `border-line`,
use pill tabs/chips, and replace the old accent-on-dark look with the Apple-Music-derived
light system. Do not leave a page looking like dark mode with inverted colours.

The TV stage (TvPlayer, KaraokeLyrics, PitchGuideBar, ScoreOverlay, SoloDrawer) is the
only place that stays dark because it overlays video: use `bg-night` / translucent
`bg-night/…`, white text, hairlines `border-white/10`, and `text-accent-bright` for
accent text. Never use dim `#a31e11` text on dark.
