export type Audio = { base64: string; mimeType: string }
export type Note = { title: string; structured_transcript: string }
export type Result = { note: Note; inputTokens: number; outputTokens: number }

/** Provider settings as plain values, so any runtime can pass them in. Each field is named after its env var. */
export type ProviderConfig = {
  LLM_PROVIDER?: string
  LLM_MODEL?: string
  STT_PROVIDER?: string
  GCLOUD_PROJECT?: string
  GCLOUD_REGION?: string
  GOOGLE_SERVICE_ACCOUNT_KEY?: string
  GEMINI_API_KEY?: string
  OPENAI_API_KEY?: string
  ANTHROPIC_API_KEY?: string
  GROQ_API_KEY?: string
  OLLAMA_URL?: string
  OLLAMA_MODEL?: string
  WHISPER_URL?: string
}

// A Record over every key, so the compiler flags a config field missing from this list.
const CONFIG_KEYS: Record<keyof ProviderConfig, true> = {
  LLM_PROVIDER: true,
  LLM_MODEL: true,
  STT_PROVIDER: true,
  GCLOUD_PROJECT: true,
  GCLOUD_REGION: true,
  GOOGLE_SERVICE_ACCOUNT_KEY: true,
  GEMINI_API_KEY: true,
  OPENAI_API_KEY: true,
  ANTHROPIC_API_KEY: true,
  GROQ_API_KEY: true,
  OLLAMA_URL: true,
  OLLAMA_MODEL: true,
  WHISPER_URL: true,
}

/** Builds the config from the runtime's env, e.g. `providerConfig((name) => Deno.env.get(name))`. */
export function providerConfig(getEnv: (name: string) => string | undefined): ProviderConfig {
  return Object.fromEntries(Object.keys(CONFIG_KEYS).map((name) => [name, getEnv(name)]))
}

export const NOTE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    structured_transcript: { type: "string" },
  },
  required: ["title", "structured_transcript"],
  additionalProperties: false,
}

export function required(config: ProviderConfig, name: keyof ProviderConfig): string {
  const value = config[name]
  if (!value) throw new Error(`Missing env ${name}`)
  return value
}

/** Throws with the upstream body so it is logged server-side; the handler never returns it. */
export async function postJson(url: string, headers: Record<string, string>, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${url} ${res.status}: ${await res.text()}`)
  return await res.json()
}

export function parseNote(text: string): Note {
  const parsed = JSON.parse(text)
  if (typeof parsed?.title !== "string" || typeof parsed?.structured_transcript !== "string") {
    throw new Error("Model output is missing title or structured_transcript")
  }
  return { title: parsed.title, structured_transcript: parsed.structured_transcript }
}

export const transcriptMessage = (transcript: string) =>
  `This is the transcript of the audio recording:\n\n${transcript}`
