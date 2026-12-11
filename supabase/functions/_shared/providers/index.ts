import { anthropic } from "./anthropic.ts"
import { geminiStudio, geminiVertex } from "./gemini.ts"
import type { Audio, ProviderConfig, Result } from "./note.ts"
import { ollama } from "./ollama.ts"
import { openai } from "./openai.ts"
import { transcribe } from "./stt.ts"

export { type ProviderConfig, providerConfig } from "./note.ts"

/** Picks the provider from LLM_PROVIDER. Gemini takes audio directly; the others transcribe first. */
export async function processNote(config: ProviderConfig, audio: Audio, systemPrompt: string): Promise<Result> {
  const provider = config.LLM_PROVIDER || "gemini-vertex"
  switch (provider) {
    case "gemini-vertex":
      return await geminiVertex(config, audio, systemPrompt)
    case "gemini":
      return await geminiStudio(config, audio, systemPrompt)
    case "openai":
      return await openai(config, await transcribe(config, audio, "openai"), systemPrompt)
    case "anthropic":
      return await anthropic(config, await transcribe(config, audio), systemPrompt)
    case "ollama":
      return await ollama(config, await transcribe(config, audio), systemPrompt)
    default:
      throw new Error(`Unknown LLM_PROVIDER ${provider}`)
  }
}
