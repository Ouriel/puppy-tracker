# Contributing to PupPace

PupPace is a personal project with one maintainer, [@Ouriel](https://github.com/Ouriel). Bug reports, ideas and pull requests are welcome; reviews happen in spare time.

## Before you start

- **Bugs and ideas:** open an [issue](https://github.com/Ouriel/puppy-tracker/issues/new/choose) first, so we agree on the change before you write code. Issues are public: leave out names, emails and health records.
- **Security problems:** never in a public issue. See [SECURITY.md](SECURITY.md).
- Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

Node 24 and npm, as in CI.

```bash
npm ci
cp .env.example .env.local    # fill only what you need
npm test
```

`npm run dev` serves the front end and proxies `/api` to port 3000, where the functions must run (for example with `vercel dev`). Never point a local run at a production database: use your own Postgres or a Neon branch. The variables and the full setup are in the [README](README.md#local-setup).

## Make a change

1. Fork the repo and branch from `main`.
2. Follow the rules in [AGENTS.md](AGENTS.md). They apply to people and coding agents alike.
3. Add or update tests for any change in behaviour. New UI text goes in both `src/i18n/en.ts` and `src/i18n/fr.ts`.
4. A change to the guesses moves the golden snapshot (`src/utils/__tests__/predictions_golden.test.ts`): explain every moved line in the pull request ([README, Testing](README.md#testing)).
5. Run the checks CI runs:

   ```bash
   npx tsc -b
   npm run lint
   npm run build
   npm test
   ```

6. Open a pull request against `main`. The template lists what to check: tests, translations, schema and privacy policy.

The `ci` check must be green before a merge. Pull requests are squash-merged, and every merge to `main` goes live.

## License of contributions

The project is under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). By opening a pull request, you agree that your contribution is shared under that license, and that Matthieu Jacquet may also license it under other terms, commercial ones included.
