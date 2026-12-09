import { anthropic } from "./anthropic.ts"
import { geminiStudio, geminiVertex } from "./gemini.ts"
import type { Audio, Result } from "./note.ts"
import { ollama } from "./ollama.ts"
import { openai } from "./openai.ts"
import { transcribe } from "./stt.ts"

/** Picks the provider from LLM_PROVIDER. Gemini takes audio directly; the others transcribe first. */
export async function processNote(audio: Audio, systemPrompt: string): Promise<Result> {
  const provider = Deno.env.get("LLM_PROVIDER") || "gemini-vertex"
  switch (provider) {
    case "gemini-vertex":
      return await geminiVertex(audio, systemPrompt)
    case "gemini":
      return await geminiStudio(audio, systemPrompt)
    case "openai":
      return await openai(await transcribe(audio, "openai"), systemPrompt)
    case "anthropic":
      return await anthropic(await transcribe(audio), systemPrompt)
    case "ollama":
      return await ollama(await transcribe(audio), systemPrompt)
    default:
      throw new Error(`Unknown LLM_PROVIDER ${provider}`)
  }
}
