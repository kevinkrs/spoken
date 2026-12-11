import { assertEquals, assertRejects } from "jsr:@std/assert@1"
import { type ConfigName, processNote, type ProviderConfig } from "./index.ts"

const NOTE = { title: "Groceries", structured_transcript: "- milk" }
const NOTE_JSON = JSON.stringify(NOTE)
const audio = { base64: btoa("audio"), mimeType: "audio/webm;codecs=opus" }

type Call = { url: string; body: unknown }

const cfg = (values: Partial<Record<ConfigName, string>>): ProviderConfig => (name) => values[name]

/** Routes fetch by URL substring to canned JSON replies and records every call. */
async function withFetch(routes: Record<string, unknown>, fn: (calls: Call[]) => Promise<void>) {
  const realFetch = globalThis.fetch
  const calls: Call[] = []
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, body: init?.body })
    const key = Object.keys(routes).find((k) => url.includes(k))
    if (!key) throw new Error(`Unexpected fetch ${url}`)
    return Promise.resolve(new Response(JSON.stringify(routes[key])))
  }) as typeof fetch
  try {
    await fn(calls)
  } finally {
    globalThis.fetch = realFetch
  }
}

Deno.test("gemini parses candidates and usage", async () => {
  const config = cfg({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "k" })
  await withFetch({
    "generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent": {
      candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: NOTE_JSON }] } }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 },
    },
  }, async () => {
    assertEquals(await processNote(config, audio, "prompt"), { note: NOTE, inputTokens: 100, outputTokens: 25 })
  })
})

Deno.test("gemini-vertex signs a service account token and calls Vertex", async () => {
  const { privateKey } = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )
  const pkcs8 = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey))))
  const key = { client_email: "sa@p.iam", private_key: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----\n` }
  const cases: [Partial<Record<ConfigName, string>>, string][] = [
    [{}, "https://aiplatform.googleapis.com/v1/projects/p/locations/global"],
    [{ GCLOUD_REGION: "europe-west1" }, "https://europe-west1-aiplatform.googleapis.com/v1/projects/p/locations/europe-west1"],
  ]
  for (const [regionConfig, base] of cases) {
    const config = cfg({ LLM_PROVIDER: "gemini-vertex", GCLOUD_PROJECT: "p", GOOGLE_SERVICE_ACCOUNT_KEY: JSON.stringify(key), ...regionConfig })
    await withFetch({
      "oauth2.googleapis.com/token": { access_token: "tok" },
      "aiplatform.googleapis.com/v1/": {
        candidates: [{ content: { parts: [{ text: NOTE_JSON }] } }],
        usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 },
      },
    }, async (calls) => {
      assertEquals(await processNote(config, audio, "prompt"), { note: NOTE, inputTokens: 7, outputTokens: 3 })
      assertEquals(calls[1].url, `${base}/publishers/google/models/gemini-3.8-flash:generateContent`)
    })
  }
})

Deno.test("openai transcribes, then parses chat completion", async () => {
  const config = cfg({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "k" })
  await withFetch({
    "/v1/audio/transcriptions": { text: "buy milk" },
    "/v1/chat/completions": {
      choices: [{ message: { content: NOTE_JSON, refusal: null } }],
      usage: { prompt_tokens: 30, completion_tokens: 8 },
    },
  }, async (calls) => {
    assertEquals(await processNote(config, audio, "prompt"), { note: NOTE, inputTokens: 30, outputTokens: 8 })
    const file = (calls[0].body as FormData).get("file") as File
    assertEquals(file.name, "note.webm")
    const chat = JSON.parse(String(calls[1].body))
    assertEquals(chat.messages[1].content.includes("buy milk"), true)
  })
})

Deno.test("anthropic parses text blocks and usage", async () => {
  const config = cfg({ LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k", STT_PROVIDER: "groq", GROQ_API_KEY: "g" })
  await withFetch({
    "api.groq.com/openai/v1/audio/transcriptions": { text: "buy milk" },
    "api.anthropic.com/v1/messages": {
      stop_reason: "end_turn",
      content: [{ type: "thinking", thinking: "" }, { type: "text", text: NOTE_JSON }],
      usage: { input_tokens: 40, output_tokens: 9 },
    },
  }, async (calls) => {
    assertEquals(await processNote(config, audio, "prompt"), { note: NOTE, inputTokens: 40, outputTokens: 9 })
    assertEquals(JSON.parse(String(calls[1].body)).model, "claude-haiku-5-5")
  })
})

Deno.test("anthropic refusal is an error", async () => {
  const config = cfg({ LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k", STT_PROVIDER: "whisper-local", WHISPER_URL: "http://w" })
  await withFetch({
    "/inference": { text: "buy milk" },
    "api.anthropic.com/v1/messages": { stop_reason: "refusal", content: [] },
  }, async () => {
    await assertRejects(() => processNote(config, audio, "prompt"), Error, "refusal")
  })
})

Deno.test("ollama uses whisper-local and parses message content", async () => {
  const config = cfg({
    LLM_PROVIDER: "ollama",
    OLLAMA_URL: "http://host.docker.internal:11434",
    OLLAMA_MODEL: "qwen3",
    STT_PROVIDER: "whisper-local",
    WHISPER_URL: "http://host.docker.internal:8080/",
  })
  await withFetch({
    "http://host.docker.internal:8080/inference": { text: "buy milk" },
    "http://host.docker.internal:11434/api/chat": {
      message: { role: "assistant", content: NOTE_JSON },
      prompt_eval_count: 50,
      eval_count: 12,
    },
  }, async (calls) => {
    assertEquals(await processNote(config, audio, "prompt"), { note: NOTE, inputTokens: 50, outputTokens: 12 })
    assertEquals(JSON.parse(String(calls[1].body)).model, "qwen3")
  })
})

Deno.test("anthropic without STT_PROVIDER is a config error", async () => {
  const config = cfg({ LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" })
  await withFetch({}, async (calls) => {
    await assertRejects(() => processNote(config, audio, "prompt"), Error, "STT_PROVIDER must be one of")
    assertEquals(calls.length, 0)
  })
})

Deno.test("malformed model output is an error", async () => {
  const config = cfg({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "k" })
  await withFetch({
    "generativelanguage.googleapis.com": { candidates: [{ content: { parts: [{ text: '{"title":"x"}' }] } }] },
  }, async () => {
    await assertRejects(() => processNote(config, audio, "prompt"), Error, "missing title")
  })
})
