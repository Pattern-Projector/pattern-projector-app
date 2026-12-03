# Contributing to Pattern Projector

Thank you for helping out!

## Branches

- `main` is the released app (app.patternprojector.com).
- `dev` is where merged changes wait for the next release (dev.patternprojector.com).

Open your pull request against **`dev`**, not `main`.

## Getting started

Fork the repo, branch from `dev`, and run it with Node 22:

```
npm ci
npm run dev
```

## Before you open a pull request

```
npm run check
npx vitest run
npx playwright test <spec>   # the specs for the area you changed
```

`npm run check` and `npx vitest run` must pass in CI before a pull request can be merged. Don't update screenshot snapshots unless the look of the app changed on purpose.

## Rules

- Everything that ships must be permissively licensed (MIT, Apache-2.0, BSD). No AGPL or GPL dependencies.
- Never commit pattern PDFs.
- Text shown to people goes in `messages/en.json` and is read with `t("Section.key")`. Check for an existing string, especially in `Common`, before adding one.
- Icons are Phosphor SVGs. To add one, add it to `scripts/update-icons.mjs` and run `npm run update-icons`.
- Keep comments and UI text plain, short and in sentence case.
- Before writing a helper, check that one doesn't already exist.

## Review can be slow

This is a one-person project, and sometimes I'm burnt out or overwhelmed with life. Reviews can take weeks. It's not that your pull request is bad. A gentle nudge after a couple of weeks is welcome.

## Issues

Please open an issue for bugs, and for ideas or questions too. I like it when discussions start as issues.

If you have an idea, I'd be happy to chat about it before you spend time on it. I can be surprisingly particular, and I've dealt with a lot of edge cases over the years that you may not have thought of.

For a bug, say what you did, what you expected, what happened, and your device and browser please.
