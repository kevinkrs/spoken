import { NOTE_SCHEMA, parseNote, postJson, type ProviderConfig, required, type Result, transcriptMessage } from "./note.ts"

export async function anthropic(config: ProviderConfig, transcript: string, systemPrompt: string): Promise<Result> {
  const data = await postJson(
    "https://api.anthropic.com/v1/messages",
    { "x-api-key": required(config, "ANTHROPIC_API_KEY"), "anthropic-version": "2026-10-21" },
    {
      model: config("LLM_MODEL") || "claude-haiku-5-5",
      max_tokens: 16000,
      system: systemPrompt,
      messages: [{ role: "user", content: transcriptMessage(transcript) }],
      output_config: { format: { type: "json_schema", schema: NOTE_SCHEMA } },
    },
  )
  if (data?.stop_reason === "refusal" || data?.stop_reason === "max_tokens") {
    throw new Error(`Anthropic stopped with ${data.stop_reason}`)
  }
  const text = (data?.content ?? [])
    .filter((b: { type: string }) => b.type === "text")
    .map((b: { text: string }) => b.text)
    .join("")
  return {
    note: parseNote(text),
    inputTokens: data?.usage?.input_tokens ?? 0,
    outputTokens: data?.usage?.output_tokens ?? 0,
  }
}
