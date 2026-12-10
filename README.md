<p align="center"><img src="docs/logo.svg" alt="Spoken logo" width="96"></p>

# Spoken

Speak a thought, get a structured note: a todo list, meeting notes or a journal entry.

**Try it:** [kevinkrs.github.io/spoken](https://kevinkrs.github.io/spoken/), a demo with canned replies; your audio never leaves the browser.

![Spoken on desktop: a structured note after recording](docs/screenshots/desktop-result.png)

## What it does

1. Record a voice note in the browser.
2. Pick a template: `todo`, `meeting` or `journal`.
3. The `process-note` edge function sends the audio to a model, which returns a title and a Markdown note.
4. The note is saved to your account and listed newest first.

| | List | Recording | Result |
|---|---|---|---|
| Desktop | ![](docs/screenshots/desktop-list.png) | ![](docs/screenshots/desktop-recording.png) | ![](docs/screenshots/desktop-result.png) |
| Phone | ![](docs/screenshots/phone-list.png) | ![](docs/screenshots/phone-recording.png) | ![](docs/screenshots/phone-result.png) |

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>React + Vite"] -->|sign in| A["Supabase Auth"]
  B -->|"audio + template id<br/>+ user token"| F["Edge function<br/>process-note"]
  F -->|verify token| A
  F -->|"record_note_usage RPC<br/>(daily quota, tokens)"| DB[("Postgres")]
  F -->|"Gemini: audio"| L["LLM provider"]
  F -->|"other providers: audio"| S["Speech-to-text"]
  S -->|transcript| L
  L -->|"title + Markdown"| F
  F -->|note| B
  B -->|"save / list / delete notes<br/>(Row Level Security)"| DB
```

- The browser never sees a prompt or a provider key. It sends a template id; the prompts live in `supabase/functions/process-note/templates.ts`.
- The function counts each request through `record_note_usage`, an atomic upsert only the service role may call, and rejects requests over the daily limit with 429.
- The browser writes the returned note to the `notes` table itself; RLS limits every user to their own rows.

## Providers

Set `LLM_PROVIDER` in the function secrets. Gemini takes the audio directly. The others first transcribe it with `STT_PROVIDER`, then send the text to the LLM.

| Provider | `LLM_PROVIDER` | Audio path | Keys needed |
|---|---|---|---|
| Gemini via Google AI Studio | `gemini` | audio-native | `GEMINI_API_KEY` |
| Gemini on Vertex AI (default) | `gemini-vertex` | audio-native | `GCLOUD_PROJECT`, `GOOGLE_SERVICE_ACCOUNT_KEY` (`GCLOUD_REGION` optional) |
| OpenAI | `openai` | STT, then LLM (STT defaults to `openai`) | `OPENAI_API_KEY` |
| Anthropic | `anthropic` | STT, then LLM (`STT_PROVIDER` required) | `ANTHROPIC_API_KEY` + STT key |
| Ollama (local) | `ollama` | STT, then LLM (`STT_PROVIDER` required) | none; `OLLAMA_URL`, `OLLAMA_MODEL` + STT |

| `STT_PROVIDER` | Model | Keys needed |
|---|---|---|
| `openai` | `gpt-transcribe` | `OPENAI_API_KEY` |
| `groq` | `whisper-large-v3-turbo` | `GROQ_API_KEY` |
| `whisper-local` | your whisper.cpp server | `WHISPER_URL`; start `whisper-server` with `--convert` (needs ffmpeg), because browsers record webm |

`LLM_MODEL` overrides the default model of any provider.

## Quick start

### Demo, no setup

```sh
bun install && VITE_BACKEND=mock bun run dev                 # http://localhost:5173/spoken/
```

`VITE_BACKEND` picks the backend at build time: `supabase` (default) or `mock` (a demo user, canned replies, notes in `localStorage`). A Convex backend is planned. The rest of this section sets up Supabase.

### With Claude Code

Open the repo in Claude Code and run `/setup-spoken`. The skill in `.claude/skills/setup-spoken/` asks for your backend and provider, checks prerequisites and walks you through every step below. It asks before each command that changes a hosted project or the GitHub repo.

### Manually

You need [bun](https://bun.sh) and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) (commands below are CLI v3; on v2 use `--linked` in place of `--remote`).

**Local** (needs Docker):

```sh
cp supabase/functions/.env.example supabase/functions/.env   # set LLM_PROVIDER and its keys
supabase start > /dev/null                                   # applies the migrations, serves the function; hides the keys it prints
supabase status -o env | grep -E '^(API_URL|PUBLISHABLE_KEY)='   # copy the URL and publishable key
cp .env.example .env.local                                   # paste them into VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY
bun install && bun run dev                                   # http://localhost:5173/spoken/
```

Create a user in Studio (`http://127.0.0.1:54323`, Authentication > Users), or set `VITE_ENABLE_SIGNUP=true` and sign up.
After editing `supabase/functions/.env`, restart the stack or run `supabase functions serve process-note --env-file supabase/functions/.env`.
After pulling new migrations, run `supabase migration up`; it keeps your data. `supabase db reset` starts from a clean slate and wipes all local data.

**Hosted:**

```sh
supabase login
supabase link --project-ref <project-ref>
cp supabase/functions/.env.example supabase/functions/.env   # set LLM_PROVIDER and its keys
supabase db push --remote                                    # migrations first
supabase secrets set --env-file supabase/functions/.env
supabase functions deploy process-note                       # then the function
cp .env.example .env.local                                   # URL and publishable key from Settings > API Keys
bun install && bun run dev
```

Create the first user under Authentication > Users in the dashboard. Then turn off "Allow new users to sign up" under Authentication > Sign In / Providers (new projects have it on), unless you want open signup. Set a spend limit with your model provider: `DAILY_NOTE_LIMIT` caps notes per account, not in total.
Under Authentication > URL Configuration, set Site URL (your Pages URL, or `http://localhost:5173/spoken/` if you only run locally) and add `http://localhost:5173/spoken/` and `https://<user>.github.io/spoken/` to Redirect URLs. Without them, Google sign-in lands on `localhost:3000` without a session.

**GitHub Pages:** without repo variables the workflow builds the `mock` demo; for Supabase, set the repo variables `VITE_BACKEND=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and `VITE_ENABLE_SIGNUP`. Then set Settings > Pages > Source to GitHub Actions. `.github/workflows/pages.yml` deploys on every push to `main`. The app is built for the `/spoken/` path (`base` in `vite.config.ts`); change it if your repo has another name.

## Configuration

- `.env.example`: client variables, copied to `.env.local`. Every `VITE_` value ships to the browser.
- `supabase/functions/.env.example`: function secrets, copied to `supabase/functions/.env` locally or set with `supabase secrets set` on a hosted project.

| Variable | Where | Default | Meaning |
|---|---|---|---|
| `VITE_BACKEND` | client | `supabase` | `supabase` or `mock` |
| `VITE_SUPABASE_URL` | client | | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | client | | Publishable (anon) key |
| `VITE_ENABLE_SIGNUP` | client | `false` | Shows the sign-up form |
| `LLM_PROVIDER` | function | `gemini-vertex` | See [Providers](#providers) |
| `LLM_MODEL` | function | per provider | Model override |
| `STT_PROVIDER` | function | `openai` for `openai`, else none | Speech-to-text for non-Gemini providers |
| `DAILY_NOTE_LIMIT` | function | `30` | Notes per user per UTC day; more returns 429 |
| `MAX_AUDIO_MB` | function | `10` | Max decoded audio size; larger returns 413 |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected by Supabase. Empty values count as unset.

## Development

| Command | What it does |
|---|---|
| `bun run dev` | Vite dev server |
| `bun run build` | Typecheck (`tsc -b`) and production build |
| `bun run lint` | ESLint |
| `bun run test` | Client unit tests (`bun test src`) |
| `bun run preview` | Serve the production build |

Function tests (Deno):

```sh
cd supabase/functions && deno test --allow-env --no-lock process-note/
```

CI (`.github/workflows/ci.yml`) runs on pushes to `main` and on pull requests: lint, client tests and build (with typecheck) with bun, and `deno check` plus `deno test` in `supabase/functions`.

## Security

- **Server-owned prompts.** The client sends a template id; unknown ids get 400. Provider keys exist only as function secrets.
- **Quota.** Every request is counted before the model is called. Over `DAILY_NOTE_LIMIT` returns 429. The limit is per account, not a total: more accounts mean more notes. A note that fails to process gives its count back. Users can read their own `token_usage` rows but not write them.
- **Input limits.** Audio over `MAX_AUDIO_MB` returns 413. The function stops reading the request body once it passes about 1.4 × `MAX_AUDIO_MB`, the base64-encoded size; a non-`audio/*` type returns 415.
- **Sign-up form hidden by default.** `VITE_ENABLE_SIGNUP=false` only hides the form. The real gate is the Supabase Auth setting "Allow new users to sign up": turn it off on a hosted project (new projects have it on) unless you want open signup. Anyone with the publishable key can call the signup API.
- **Errors.** Provider error bodies are logged server-side; the client gets a short generic message.
- **Audio is not stored.** The function processes it in memory; only the note text is saved.

## Limits

- No offline queue or retry: a recording is processed right after you stop, and is lost if that fails.
- No sharing or export, and no editing of a note after it is saved (create and delete only).
- Prompts are in English.
- Token usage is recorded per user and day but not shown in the app.
- The "Continue with Google" button works only once Google is configured as a Supabase Auth provider.

## Licence

[Apache 2.0](LICENSE)
