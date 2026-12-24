# Architecture

Static Preact app. No server. All study material comes at run time from a private repository through `api.github.com`, using a token the learner enters once. This repository must never contain textbook content.

## Rules

1. **No textbook content** in code, tests, fixtures, comments, docs or commit messages: no words lists, sentences, glosses, audio, page images. Tests use `tests/fixtures/library.ts` (invented material). `npm run leak-check` enforces this.
2. **The log is the only truth.** Anything worth remembering is an event (`src/core/types.ts`) written with `append()`. Screens read `state`, `settings`, `deck` (`src/core/store.ts`), which are replays of the log. Never store derived progress.
3. **Times and tones are data, not judgements.** No streaks, points, praise, leaderboards, pronunciation scores, or backlog counts. Never show how many reviews are overdue. Say what happened ("wrong tone: you chose 2–4, it is 2–3"), not how she should feel.
4. **Works offline**, and without a connection to the repository once material is on the device (`repo.value` is null then). Only `github.ts` uses the network. Every screen must work without audio: hide or explain, never break.
5. Writes to GitHub go only under `progress/` (`writeProgress` enforces it).
6. Runtime dependencies stay at four: preact, @preact/signals, idb, ts-fsrs. Ask before adding one.

## Layout

| Path | Role |
|---|---|
| `src/core` | log, replay, scheduling, content, backup, audio playback, phonetics. No JSX. |
| `src/strings.ts` | every interface string |
| `src/styles/theme.css` | every visual value |
| `src/styles/app.css` | rules of the shared components; module rules go in `src/styles/<module>.css` |
| `src/ui/kit.tsx` | shared components |
| `src/ui/drill.tsx` | frame, timer and keys shared by the drills |
| `src/data` | reference content written for the app, marked `source: 'agent'` |
| `src/write` | stroke grading, writing pad, stroke animation |
| `src/speech` | recorder, pitch tracking, contour drawing |
| `src/screens` | one file per screen; `src/app.tsx` maps routes to them |

Routes are `#/name/arg`. Navigate with `go('name', arg)`. `route.value[0]` is the name.

| Route | File | Notes |
|---|---|---|
| `today` | `Today.tsx` | start session, what else to do, minutes today |
| `session` | `Session.tsx` | flashcards |
| `learn/:wordId` | `Learn.tsx` | watch, trace, recall |
| `lessons` | `Lessons.tsx` | list, unlock switches (`aria-label="Lesson N"`) |
| `lesson/:vol/:n` | `LessonView.tsx` | words, texts, grammar of one lesson |
| `text/:id` | `TextPlayer.tsx` | dialogue or reading with sentence playback |
| `practice` | `Practice.tsx` | list of drills |
| `shadow/:textId?` | `Shadow.tsx` | shadowing |
| `tones` | `Tones.tsx` | tone-pair identification |
| `zhuyin` | `ZhuyinTrainer.tsx` | 37 symbols and tone marks |
| `dictation/:lesson?` | `Dictation.tsx` | hear, write or type |
| `lookalikes` | `Lookalikes.tsx` | mixed sets of similar characters |
| `progress` | `Progress.tsx` | minutes per activity, weekly summary |
| `rework` | `Rework.tsx` | cards set aside |
| `settings` | `SettingsScreen.tsx` | all settings, backup, export, credits |

Routes shown inside the shell (navigation rail): today, lessons, lesson, practice, progress, settings. Everything else is full screen (`FullScreen`), with a close button that returns to where it was opened from.

## Look and text (the owner will restyle and rewrite both later)

- **Theme.** Every colour, font, size, space, radius, border, shadow and duration is a named variable in `src/styles/theme.css`. No other CSS file contains a literal value for these (allowed elsewhere: `0`, `%`, `fr`, `auto`, `dvh`, `calc()` over variables, `em` inside character/reading layout, and `px` in `@media` conditions). Missing something? Add a named variable to the theme.
- **No styles in components.** No `style=` attribute, no colour or pixel value in TSX. Data-driven geometry is drawn with SVG attributes, coloured by CSS classes.
- **Shared components.** Build screens from `src/ui/kit.tsx` (`Page Section FullScreen Panel Stack Cluster Actions Rows Row Text Help Notice Bar Table Button PlayButton Seg Switch Stepper Field Icon Zh Bpmf Glyph Glyphs`). If several screens need something else, add it to the kit; a module stylesheet is only for what is truly special to one screen (writing cell, pitch chart, tone buttons, Zhuyin keyboard).
- **Strings.** Every user-facing string, accessible names included, is in `src/strings.ts` and used as `t('key', {n})`. No text literals in components. Each module edits only its own section of that file.
- **Copy.** Two kinds, kept apart so that the owner can edit or drop the second. *Labels* (all keys except `help.*`): short, needed. *Help* (`help.*`): one or two plain sentences where a person would otherwise be stuck or misread the screen; shown only through `<Help k="help.…" />`, which disappears without a gap when the string is empty. A screen must be complete and usable with every `help.*` string empty. No encouragement, no exclamation marks. Errors: what happened, as a label; what to do, as help if it is not obvious.
- **Learning content is not interface text.** Glosses, grammar explanations and sentences come from the material and are shown as they are, never written or paraphrased here. Where the app cannot work without explanatory content that the book lacks, it goes into `src/data/*.ts` as data with `source: 'agent'` on every such item, so that it can be found and replaced.
- `npm run style-check` enforces all of this.
- iPad first (1180×820 and 820×1180), must also hold at 390 px wide. Touch targets at least `--tap`. Nothing important within `--safe-bottom` of the bottom edge. Light and dark.
- Chinese always goes through `Zh` or `Glyphs`; any other Chinese text needs `lang="zh-Hant-TW"`.
- In the grading screens the action buttons keep their place from card to card.

## iPad Safari facts to respect

- Audio plays only after a tap in this launch; `play()` returns `false` when blocked and sets `audioBlocked`. Offer a play button; do not loop.
- Slow playback: `play(id, 0.75)`. Never `AudioBufferSourceNode.playbackRate` (shifts pitch).
- Never play the model while the microphone is open. Before recording `audioMode('play-and-record')`; after it stop every track, then `audioMode('playback')`.
- Read `AudioContext.sampleRate` each time. Capture PCM in an AudioWorklet, not MediaRecorder.
- Pencil: `touch-action: none`, non-passive `touchstart`/`touchmove` with `preventDefault`, ignore non-pen pointers after a pen was seen, use `getCoalescedEvents()` and drop samples whose timestamp is not newer, draw only between down and up, handle `pointercancel`.
- No `window.open`, no `target=_blank`.
- The app may be killed at any moment: append events as they happen, not at the end.

## Tests

`npm test` (Vitest, `tests/unit`), `npm run e2e` (Playwright against `vite preview`, GitHub faked by `tests/e2e/helpers.ts`). Expected values in tests come from an independent source (published reference, hand calculation, the Ministry data), not from running the code.
