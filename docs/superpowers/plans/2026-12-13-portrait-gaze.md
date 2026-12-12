# Portrait Gaze Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the home page portrait look toward the mouse while keeping the face still.

**Architecture:** Keep the existing two-frame PNG as the CSS background. After decoding a second sprite, a deferred home page script selects rows with `background-position`. The existing CSS blink always shows the bottom row for 150 ms.

**Tech Stack:** Bun, vanilla JavaScript, Pillow, Playwright and Chromium.

**Spec:** [Portrait gaze](../specs/2026-12-13-portrait-gaze-design.md)

## Global Constraints

- Both languages; eight directions plus forward. Change only whole pixels within the eyes.
- Keep the original portrait on load failure. Ignore touch and disable movement for reduced motion.

## Review Focus

- A mirrored diagonal must not send either eye the wrong way.
- A pointer moving during the blink must determine the reopened gaze.
- A stationary pointer must stay the target when the page moves.
- Leaving the page or changing motion preferences must clear stale gaze.
- A failed sprite request must leave the face visible.

### Task 1: Directional artwork

**Files:** Create `apps/site/public/hero-gaze.png` and `apps/site/scripts/hero_gaze.py`. Extend `apps/site/scripts/favicon_test.py` alongside the existing portrait checks.

**Interface:** Read `apps/site/public/hero-portrait.png`. Output ten 64×64 rows: original, E, SE, S, SW, W, NW, N, NE, original blink.

- [ ] Test `test_hero_gaze`: compare the first and last frames byte-for-byte to the source pixels, check all differences stay in the eyes, and check both pupils move in the expected direction for each row.
- [ ] Run `bun test apps/site/scripts/favicon.test.ts` with Pillow 13.0.0 and confirm the missing artwork fails.
- [ ] Generate the sprite from the original palette with `python3 apps/site/scripts/hero_gaze.py`. Keep the eyelids and eye outlines fixed.
- [ ] Rerun the asset test, expect pass, and inspect all poses at actual size. Commit the sprite, generator and check together.

### Task 2: Mouse tracking and blink integration

**Files:** Create `apps/site/public/hero-gaze.js`, load it with `defer` in `apps/site/pages/index.html` and `apps/site/pages/index.ru.html`, and extend `apps/site/tests/ui-refinements.browser.ts`.

**Interface:** Use Task 1's row order and `.hero-portrait`. The CSS `portrait-blink` animation overrides the selected row while active.

- [ ] Extend the English and Russian portrait checks: sample left, right, diagonal, centered and exit positions, checking the displayed row and fixed bounds. Move during a blink and check the new gaze after reopening.
- [ ] Exercise scroll, resize, back navigation, touch, live reduced motion and blocked sprite loading. Check that the portrait tracks after returning and falls back to forward when appropriate.
- [ ] Run `bun apps/site/tests/ui-refinements.browser.ts` with Playwright, Chrome and built CSS; expect the first off-center check to fail.
- [ ] Decode the sprite before swapping. Use the eye midpoint (32, 39) in 64px coordinates, a neutral zone over the eyes and the nearest 45° sector. Coalesce mouse, scroll and resize events per frame; change position only on sector changes. Reset on exit, page hide or motion preference change. Register listeners once per document.
- [ ] Verify with `bun run test`, `bun run lint`, `bun run preview` and `bun run test:browser`. Check the gaze at displayed size, then commit the script, templates and browser checks together.
