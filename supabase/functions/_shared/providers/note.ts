export type Audio = { base64: string; mimeType: string }
export type Note = { title: string; structured_transcript: string }
export type Result = { note: Note; inputTokens: number; outputTokens: number }

export type ConfigName =
  | "LLM_PROVIDER"
  | "LLM_MODEL"
  | "STT_PROVIDER"
  | "GCLOUD_PROJECT"
  | "GCLOUD_REGION"
  | "GOOGLE_SERVICE_ACCOUNT_KEY"
  | "GEMINI_API_KEY"
  | "OPENAI_API_KEY"
  | "ANTHROPIC_API_KEY"
  | "GROQ_API_KEY"
  | "OLLAMA_URL"
  | "OLLAMA_MODEL"
  | "WHISPER_URL"

/** Reads a setting by its env var name, so each runtime passes its own env lookup, e.g. `(name) => Deno.env.get(name)`. */
export type ProviderConfig = (name: ConfigName) => string | undefined

export const NOTE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    structured_transcript: { type: "string" },
  },
  required: ["title", "structured_transcript"],
  additionalProperties: false,
}

export function required(config: ProviderConfig, name: ConfigName): string {
  const value = config(name)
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
