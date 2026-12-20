# Security policy

## Supported versions

Only the live app, [puppace.vercel.app](https://puppace.vercel.app), and the `main` branch get fixes. Every merge to `main` goes live, so there are no older releases to patch.

## Report a vulnerability

Don't open a public issue. Report it privately through GitHub: [Report a vulnerability](https://github.com/Ouriel/puppy-tracker/security/advisories/new) (Security tab). Only the maintainer can read it.

Include what you found, the steps to reproduce it and the impact you expect. You will get an answer in the report's thread. Once a fix is live, the advisory is published, with credit to you if you want it.

## Testing rules

The live app holds real families' data.

- Test on a local copy, or with your own account and your own household.
- Don't read, change or delete another household's data, and stop as soon as you see any. Say so in your report.
- No load or denial-of-service tests against the live app, and no automated scanning of it.
