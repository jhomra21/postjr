# How shadcn/ui animates overlays (verified from source, 2026-11-10)

Read from `main` of shadcn-ui/ui, radix-ui/primitives, Wombosvideo/tw-animate-css and `master` of mui/base-ui. Behaviour reference only; J-Post ports the pattern, not the code.

## Classes

shadcn now ships three bases: `apps/v4/registry/bases/{radix,base,aria}/ui/*.tsx`, plus the older `new-york-v4` (Radix). Base and Aria components use named `cn-*` classes defined per style in `apps/v4/registry/styles/style-*.css`.

| Surface | new-york-v4 (Radix) | style-vega.css (Base UI / React Aria) |
| --- | --- | --- |
| Popover, dropdown menu | `data-[state=open]:animate-in fade-in-0 zoom-in-95`, `data-[state=closed]:animate-out fade-out-0 zoom-out-95`, `data-[side=bottom]:slide-in-from-top-2` (and the other three sides), `origin-(--radix-…-transform-origin)` | Same, with `data-open` / `data-closed` (Aria: `data-entering` / `data-exiting`), `duration-100` |
| Tooltip | Same as popover; enters on mount, `data-[state=closed]:animate-out` | Same, `data-open` and `data-[state=delayed-open]` |
| Dialog content | fade + zoom 95, `duration-200` | fade + zoom 95, `duration-100` |
| Dialog/sheet overlay | fade in/out | fade in/out, `duration-100` |
| Sheet | `transition ease-in-out`, closed `duration-300`, open `duration-500`, slides from its edge | Base: `transition duration-200 ease-in-out`, `data-starting-style` / `data-ending-style` set `opacity-0` and a 2.5rem translate toward its edge (not a full-width slide) |

tw-animate-css (`src/tw-animate.css`): `animate-in`/`animate-out` default to `150ms` and `ease`; `slide-in-from-top-2` is `2 * var(--spacing)`, 8px at Tailwind's default spacing.

## Keeping the element until the exit ends

- Radix `Presence` (`packages/react/presence/src/presence.tsx`): when `present` turns false, it reads the computed `animation-name`. If it is `none` or the node is `display: none`, it unmounts at once. Otherwise it waits for `animationend` or `animationcancel` of the current animation, and sets `animation-fill-mode: forwards` while it unmounts so the node does not flash back to its resting style for a frame.
- Base UI `useAnimationsFinished` (`packages/react/src/internals/useAnimationsFinished.ts`, `utils/getFiniteAnimations.ts`): waits on `element.getAnimations()` filtered to finite animations (an infinite animation's `finished` never resolves), waits again for replacements if one is cancelled, takes an `AbortSignal` so a reopen cancels the pending close, and flushes the unmount before paint to avoid a flash.

## What J-Post takes from this

Data-state attributes on every overlay, keyframe enter and exit (fade, zoom 0.95, a short slide from the trigger side, origin toward the trigger), and a close that waits for the element's finite animations with an abort on reopen and no flash frame. Durations come from J-Post's design plan, not shadcn's.
