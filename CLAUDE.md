# 3d_print_calc – Notes for Claude Code

Web app for calculating the cost of 3D printing jobs. Multiple users, each user sees only their own data.
Runs in Docker on a VPS behind Traefik.

**The full plan is in `docs/PLAN.md`. Work through it phase by phase.**

## Language

- **Everything in the repository is in English:** code, identifiers, comments, docs, README, commit messages, PR titles and descriptions, test names, migration files.
- **Talk to the user in German** (chat replies, questions, summaries).
- The app's user interface is German by default. All UI strings live in `public/js/i18n/de.js` (English keys, German text), never hard-coded in views. This keeps an English UI possible later by adding `en.js`.

## Workflow

- Only **one phase** per session / pull request. Move on only when the phase's "Done when" criteria are met.
- After each phase, tick the completed checkboxes in `docs/PLAN.md` (`- [x]`).
- Small, meaningful commits.
- Before reporting a phase as done: `npm test` and `npm run lint` must pass, and `docker compose build` must succeed.
- If the plan is unclear or contradicts a requirement: ask, don't guess.

## Stack (fixed, do not change without asking)

- Node.js 22 LTS, ES modules (`"type": "module"`), **no TypeScript, no frontend build step**
- Backend: Express 5, `better-sqlite3`, `zod` for validation, `argon2` for passwords
- Frontend: plain HTML + CSS + JavaScript modules served from `public/`, no frameworks
- Calculation logic only in `shared/calc.js` – imported by both backend **and** frontend
- Tests: `vitest` (calculation logic, API including user isolation)
- Lint/format: `eslint` + `prettier`

## Hard rules

1. **User isolation:** every query on user data filters with `user_id = ?` taken from the session. Never use an ID from the request without this filter. For every new resource, write a test proving that user B can neither read, update nor delete user A's data (response 404).
2. **No sign-up without an invite.** New accounts are created only via a valid invite link.
3. **Store money as integer cents** (`INTEGER`). Grams, minutes, watts also as plain numbers without unit text. Round only for display and for the final price.
4. **No secrets in the repo.** Everything configurable via environment variables, documented in `.env.example`.
5. UI number format is German (`1.234,56 €`), and the UI must work well on mobile.
