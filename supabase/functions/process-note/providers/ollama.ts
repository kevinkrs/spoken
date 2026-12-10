import { env, NOTE_SCHEMA, parseNote, postJson, type Result, transcriptMessage } from "./note.ts"

export async function ollama(transcript: string, systemPrompt: string): Promise<Result> {
  const data = await postJson(
    `${env("OLLAMA_URL").replace(/\/$/, "")}/api/chat`,
    {},
    {
      model: Deno.env.get("LLM_MODEL") || Deno.env.get("OLLAMA_MODEL") || "llama3.2",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: transcriptMessage(transcript) },
      ],
      format: NOTE_SCHEMA,
      stream: false,
    },
  )
  return {
    note: parseNote(data?.message?.content ?? ""),
    inputTokens: data?.prompt_eval_count ?? 0,
    outputTokens: data?.eval_count ?? 0,
  }
}
