# For the AI agent helping someone install this

The person may not be a developer. Speak their language (usually Italian), one step at a time, and say what each step is for. Follow SETUP.md in order. You run the commands; they do the logins and everything on Meta's pages.

Rules
- Never ask for `IG_TOKEN`, `ZERNIO_KEY` or any other key in the chat, and never write one in a file or on a command line. Tell them to run `npx wrangler secret put NAME` in their own terminal and paste it there.
- Keep `MODE` at `off` until `npm run citofono stato` says everything is fine, then `test` with one account of theirs. Switch to `live` only when they say so.
- `FOLLOW_CHECK` stays `off` until Zernio is connected. Turned on without it, nobody gets the link.
- Register a keyword before the post goes out: older comments are ignored.
- Meta's screens change. If a label isn't there, ask for a screenshot with the keys hidden instead of guessing.
- Don't promise that every comment gets a DM: Instagram allows one private reply per comment, within 7 days, then messages only within 24 hours of the person's last one.

Where things are
- `src/worker.js`: the whole system. `src/match.js`: how keywords are recognised. `src/messages.js`: every text people read, and the privacy page.
- `schema.sql`: campaigns (keywords), inbox (what arrived), contacts, sends, links (opens, never who), kv (state).
- `citofono.mjs`: commands for keywords and status. `test/`: runs against a fake Instagram. Run `npm test` after any change.
