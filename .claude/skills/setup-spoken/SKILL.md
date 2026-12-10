---
name: setup-spoken
description: Set up a new Spoken instance (Supabase backend, process-note function, model provider, web client) on a hosted Supabase project or a fully local stack. Use when the user wants to install, self-host, configure or deploy Spoken.
disable-model-invocation: true
---

Walk the user through a working Spoken instance: a signed-in user records a note and gets a structured result back. Run the steps in order; each ends on its **Done when** line.

## Rules

- **Secrets stay with the user.** The user types API keys, service account JSON and DB passwords into the gitignored files or prompts themselves. Write files with empty values and tell the user which lines to fill. Show only variable names, never values. Before any commit, run `git status` and confirm no `.env`, `supabase/functions/.env` or `.env.local` is staged.
- **Remote changes need a yes in chat.** Before every command that changes a hosted project or the GitHub repo (`db push --remote`, `secrets set`, `functions deploy`, `gh variable set`), show the exact command and wait for the user's yes. The Supabase CLI v3 does not prompt in an agent's shell, so pass `--yes` only after that yes. Interactive commands (`supabase login`, `supabase link`) the user runs themselves; see step 3.
- **Deploy order:** migrations first, then the function. The function calls the `record_note_usage` RPC from the latest migration.
- **Cost guard:** have the user set a spend limit or budget alert in the provider's console. `DAILY_NOTE_LIMIT` (default 30 notes per user per UTC day) is the app-side cap, per account, not in total.

## 1. Choose

Ask both questions in one message:

1. **Backend:** hosted Supabase project (new or existing), or fully local (`supabase start` in Docker)?
2. **Model provider.** Gemini takes audio directly (audio-native, one call); the others transcribe first, then send the text to the LLM (two-step).

| Choice | `LLM_PROVIDER` | Secrets to fill |
|---|---|---|
| Gemini, AI Studio key (simplest) | `gemini` | `GEMINI_API_KEY` |
| Gemini on Vertex | `gemini-vertex` | `GCLOUD_PROJECT`, `GCLOUD_REGION`, `GOOGLE_SERVICE_ACCOUNT_KEY` |
| OpenAI (STT defaults to OpenAI) | `openai` | `OPENAI_API_KEY` |
| Anthropic + STT | `anthropic` | `ANTHROPIC_API_KEY`, `STT_PROVIDER` + its key |
| Local Ollama + whisper.cpp | `ollama` | `OLLAMA_URL`, `OLLAMA_MODEL`, `STT_PROVIDER=whisper-local`, `WHISPER_URL` |

`STT_PROVIDER` is `openai` (needs `OPENAI_API_KEY`), `groq` (needs `GROQ_API_KEY`) or `whisper-local` (needs `WHISPER_URL`). Every variable is documented in `supabase/functions/.env.example`.

**Done when** both answers are recorded.

## 2. Prerequisites

Check each with `--version` and report what is missing; the user installs it.

- `bun` (web client) and `supabase` CLI. Commands below are CLI v3; on v2 use `--linked` where this file says `--remote`.
- Docker (or OrbStack): local mode only.
- `deno`: optional, only to run the function tests.
- Ollama: `ollama pull <model>` and a running `ollama serve`.
- whisper.cpp: `whisper-server -m <model.bin> --port 8080 --convert`. Browsers record webm; `--convert` makes the server convert it with ffmpeg, so ffmpeg must be installed.
- Ollama and whisper.cpp in hosted mode: the hosted function must reach them on a public URL; `host.docker.internal` works only for the local stack.

**Done when** every tool the chosen path needs prints a version.

## 3. Backend

### Local

1. `supabase start > /dev/null`: like `status`, `start` prints the secret and service role keys, so drop its stdout; errors still reach stderr. The first start applies `supabase/migrations/`. New migrations later: `supabase migration up` applies the pending ones and keeps data. Use `supabase db reset` only when the user wants a clean slate: it wipes all local data, so ask first.
2. `supabase status -o env | grep -E '^(API_URL|PUBLISHABLE_KEY)='`: note the URL and the publishable key for step 5. Plain `supabase status` also prints the secret and service role keys; never run it unfiltered.

### Hosted

1. New project: the user creates it in the Supabase dashboard and notes the DB password and project ref.
2. The user runs `supabase login` (browser code), then `supabase link --project-ref <ref>` (DB password) themselves: in their own terminal, or in Claude Code with the `!` prefix (`! supabase login`). To skip the password prompt, they set `SUPABASE_DB_PASSWORD` in their own shell first. Never ask for the password in chat.
3. Preview: `supabase db push --dry-run --remote`. After the user's yes: `supabase db push --remote --yes`.
4. Dashboard, Settings > API Keys: note the project URL and publishable key for step 5.

**Done when** the three migrations in `supabase/migrations/` are applied to the target.

## 4. Function secrets

1. `cp supabase/functions/.env.example supabase/functions/.env`. Set `LLM_PROVIDER`; empty values count as unset. The user fills the secret values. Vertex service account key: the user keeps `key.json` outside the repo, deletes the empty `GOOGLE_SERVICE_ACCOUNT_KEY=` line, and runs this themselves, so the key goes straight into the file and never into the chat:

   ```sh
   printf "GOOGLE_SERVICE_ACCOUNT_KEY='%s'\n" "$(jq -c . /path/outside/repo/key.json)" >> supabase/functions/.env
   ```

   Never run `jq`, `cat` or anything else that prints the key or the filled `.env` file.
2. Do not set `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY`; Supabase injects them.
3. Local: the stack reads `supabase/functions/.env` when it starts. After edits, run `supabase functions serve process-note --env-file supabase/functions/.env` (or `supabase stop && supabase start > /dev/null`).
4. Hosted, after the user's yes, in this order:
   - `supabase secrets set --env-file supabase/functions/.env --yes`
   - `supabase functions deploy process-note --yes`

   `verify_jwt = false` in `supabase/config.toml` is intended: the function checks the user token itself.

**Done when** a call without a user token returns HTTP 401 from the function: `curl -i -X POST <project-url>/functions/v1/process-note -H "apikey: <publishable-key>"`.

## 5. Web client and first user

1. `cp .env.example .env.local`; set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from step 3. Every `VITE_` value ships to the browser: publishable key only, never a secret or service role key.
2. First user. `VITE_ENABLE_SIGNUP` only shows or hides the sign-up form; the Supabase Auth signup setting is the real gate.
   - Local: create the user in Studio (`http://127.0.0.1:54323`, Authentication > Users), or set `VITE_ENABLE_SIGNUP=true` and sign up (local config allows signup without email confirmation).
   - Hosted: Dashboard > Authentication > Users > Add user, with auto-confirm. Then have the user turn off "Allow new users to sign up" under Authentication > Sign In / Providers (new projects have it on), unless they want open signup; anyone with the publishable key can call the signup API.
3. The "Continue with Google" button needs the Google provider configured in Supabase Auth; skip it otherwise. Hosted: have the user set, under Authentication > URL Configuration, Site URL (the Pages URL, or `http://localhost:5173/spoken/` for local use only) and add `http://localhost:5173/spoken/` and `https://<user>.github.io/spoken/` to Redirect URLs. Without them, Google sign-in lands on `localhost:3000` without a session.

**Done when** `.env.local` holds both values, one user exists and, on a hosted project, the user confirms "Allow new users to sign up" is off (or that they chose open signup).

## 6. Run and smoke test

1. `bun install && bun run dev`, then open `http://localhost:5173/spoken/` (`base` in `vite.config.ts` is `/spoken/`).
2. Sign in. A welcome note appears on first login.
3. Pick the `todo` template, record "Buy milk and call Sam tomorrow", stop.
4. Failures: local logs come from the `supabase functions serve` terminal, or `docker logs` of the `supabase_edge_runtime_*` container when the stack serves the function; hosted logs are in Dashboard > Edge Functions > process-note > Logs. The client only sees short messages ("Daily note limit reached" is a 429).

**Done when** a new note with a title and a markdown list appears and survives a page reload.

## 7. Optional: GitHub Pages

1. Repo variables (not secrets; they ship to the browser), each after the user's yes: `gh variable set VITE_BACKEND --body supabase` (without it Pages builds the `mock` demo), `gh variable set VITE_SUPABASE_URL --body <url>`, same for `VITE_SUPABASE_PUBLISHABLE_KEY` and `VITE_ENABLE_SIGNUP`.
2. Settings > Pages > Source: GitHub Actions. `.github/workflows/pages.yml` builds and deploys on every push to `main`.
3. A repo not named `spoken` changes `base` in `vite.config.ts` to `/<repo>/`.
4. Hosted Supabase: add the Pages URL under Authentication > URL Configuration (Site URL and redirect URLs).

**Done when** the Pages URL loads and the smoke test passes there.
