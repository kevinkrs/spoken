import { NOTE_SCHEMA, parseNote, postJson, type ProviderConfig, required, type Result, transcriptMessage } from "./note.ts"

export async function openai(config: ProviderConfig, transcript: string, systemPrompt: string): Promise<Result> {
  const data = await postJson(
    "https://api.openai.com/v1/chat/completions",
    { Authorization: `Bearer ${required(config, "OPENAI_API_KEY")}` },
    {
      model: config("LLM_MODEL") || "gpt-6-luna",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: transcriptMessage(transcript) },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "note", strict: true, schema: NOTE_SCHEMA },
      },
    },
  )
  const message = data?.choices?.[0]?.message
  if (message?.refusal) throw new Error(`OpenAI refused: ${message.refusal}`)
  return {
    note: parseNote(message?.content ?? ""),
    inputTokens: data?.usage?.prompt_tokens ?? 0,
    outputTokens: data?.usage?.completion_tokens ?? 0,
  }
}
