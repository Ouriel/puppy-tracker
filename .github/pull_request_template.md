## What and why

<!-- What changes for the family using the app, and why. Link the issue: "Closes #123". -->

## Checks

- [ ] `npx tsc -b`, `npm run lint`, `npm run build` and `npm test` pass
- [ ] Tests added or updated for any change in behaviour
- [ ] Golden snapshot unchanged, or every moved line explained above
- [ ] New UI text in both `src/i18n/en.ts` and `src/i18n/fr.ts`
- [ ] Schema change: a numbered file in `migrations/` plus `src/db/schema.ts`, or none
- [ ] What is stored, a provider, a region or a retention changed: `public/privacy.html` updated in both languages, or none
