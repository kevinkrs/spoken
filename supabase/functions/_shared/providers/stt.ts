import { type Audio, type ProviderConfig, required } from "./note.ts"

// OpenAI-style endpoints pick the decoder from the file extension, so "audio/webm;codecs=opus" must become "note.webm".
const EXTENSIONS: Record<string, string> = { mpeg: "mp3", "x-m4a": "m4a", "x-wav": "wav", wave: "wav" }

function audioFile(audio: Audio): File {
  const subtype = audio.mimeType.split(";")[0].split("/")[1] ?? "webm"
  // A plain loop: Uint8Array.from(string, fn) builds an intermediate array of every byte, which runs a
  // 64 MiB Convex action out of memory on a few MB of audio.
  const binary = atob(audio.base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new File([bytes], `note.${EXTENSIONS[subtype] ?? subtype}`, { type: audio.mimeType })
}

async function postForm(url: string, headers: Record<string, string>, form: FormData): Promise<string> {
  const res = await fetch(url, { method: "POST", headers, body: form })
  if (!res.ok) throw new Error(`${url} ${res.status}: ${await res.text()}`)
  const data = await res.json()
  if (typeof data?.text !== "string") throw new Error(`${url} returned no text`)
  return data.text
}

/** `fallback` is the STT provider implied by the LLM provider (openai), if any. */
export function transcribe(config: ProviderConfig, audio: Audio, fallback?: string): Promise<string> {
  const provider = config("STT_PROVIDER") || fallback
  const form = new FormData()
  form.append("file", audioFile(audio))

  switch (provider) {
    case "openai":
      form.append("model", "gpt-transcribe")
      return postForm("https://api.openai.com/v1/audio/transcriptions", {
        Authorization: `Bearer ${required(config, "OPENAI_API_KEY")}`,
      }, form)
    case "groq":
      form.append("model", "whisper-large-v3-turbo")
      return postForm("https://api.groq.com/openai/v1/audio/transcriptions", {
        Authorization: `Bearer ${required(config, "GROQ_API_KEY")}`,
      }, form)
    case "whisper-local":
      form.append("response_format", "json")
      return postForm(`${required(config, "WHISPER_URL").replace(/\/$/, "")}/inference`, {}, form)
    default:
      throw new Error(
        `STT_PROVIDER must be one of openai, groq, whisper-local for LLM_PROVIDER=${config("LLM_PROVIDER")} (got ${provider})`,
      )
  }
}
