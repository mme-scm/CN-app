# CN-app

Mandarin study app for iPad (installable web app, offline). TypeScript, Preact, Vite. No server, no accounts.
Structure and rules: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Commands

Node 22.18 or later.

| | |
|---|---|
| `npm ci` | install |
| `npm run dev` | development server |
| `npm test` | unit tests |
| `npm run typecheck` | types |
| `npm run style-check` | looks only in `src/styles/theme.css`, words only in `src/strings.ts` |
| `npm run build` | checks, builds to `dist/` |
| `npm run e2e` | browser tests of the build; first time: `npx playwright install chromium` |
| `npm run leak-check -- --materials ../CN-materials` | before every push |
| `npm run icons` | redraw the icons from the theme colours |

## Change

| | |
|---|---|
| Looks | `src/styles/theme.css` |
| Words | `src/strings.ts`; optional texts are `help.*`, off with `SHOW_HELP = false` |
| Defaults | `src/core/settings.ts` |

## Deployment

Push to `main`: checks, tests, GitHub Pages (`.github/workflows/deploy.yml`).
Once: repository Settings, Pages, Source: GitHub Actions.
A new version is loaded in the background and used from the next launch.

## Content

- Private repository, read at run time through `api.github.com` with a token entered on the device.
- `content/` material, `progress/` review history. The app writes only below `progress/`.
- Token: fine-grained, that repository only, Contents: Read and write.

## No textbook content here

No text, audio, page images or PDF from a textbook, in any file, commit or message. Tests use invented material (`tests/fixtures/library.ts`).
CI knows the material only by heuristics; the comparison with the real files is the local `leak-check` above.

## Credits

- Stroke order and outlines: Ministry of Education, R.O.C. (Taiwan), [國字標準字體筆順學習網](https://stroke-order.learningweb.moe.edu.tw/), CC BY-NC-ND 3.0 TW, through [taiwan-strokes](https://github.com/taiwancards/taiwan-strokes). Not part of this repository.
- Scheduling: [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), MIT.
