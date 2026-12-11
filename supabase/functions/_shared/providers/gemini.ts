import { type Audio, NOTE_SCHEMA, parseNote, postJson, type ProviderConfig, required, type Result } from "./note.ts"

const DEFAULT_MODEL = "gemini-3.8-flash"

// Vertex documents the OpenAPI-style responseSchema (uppercase types); AI Studio documents responseJsonSchema.
const VERTEX_SCHEMA = {
  type: "OBJECT",
  properties: { title: { type: "STRING" }, structured_transcript: { type: "STRING" } },
  required: ["title", "structured_transcript"],
}

function requestBody(audio: Audio, systemPrompt: string, schema: Record<string, unknown>) {
  return {
    contents: [{
      role: "user",
      parts: [
        { inlineData: { mimeType: audio.mimeType, data: audio.base64 } },
        { text: "Process this audio recording according to your instructions." },
      ],
    }],
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: { responseMimeType: "application/json", ...schema },
  }
}

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
}

function parseResponse(data: GeminiResponse): Result {
  const parts = data.candidates?.[0]?.content?.parts ?? []
  const text = parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("")
  const usage = data.usageMetadata ?? {}
  return {
    note: parseNote(text),
    inputTokens: usage.promptTokenCount ?? 0,
    outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
  }
}

export async function geminiStudio(config: ProviderConfig, audio: Audio, systemPrompt: string): Promise<Result> {
  const model = config("LLM_MODEL") || DEFAULT_MODEL
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { "x-goog-api-key": required(config, "GEMINI_API_KEY") },
    requestBody(audio, systemPrompt, { responseJsonSchema: NOTE_SCHEMA }),
  )
  return parseResponse(data)
}

export async function geminiVertex(config: ProviderConfig, audio: Audio, systemPrompt: string): Promise<Result> {
  const model = config("LLM_MODEL") || DEFAULT_MODEL
  const project = required(config, "GCLOUD_PROJECT")
  // gemini-3.8-flash is served from global (and us/eu multi-regions), which has no region prefix in the host.
  const region = config("GCLOUD_REGION") || "global"
  const host = region === "global" ? "aiplatform.googleapis.com" : `${region}-aiplatform.googleapis.com`
  const data = await postJson(
    `https://${host}/v1/projects/${project}/locations/${region}/publishers/google/models/${model}:generateContent`,
    { Authorization: `Bearer ${await getAccessToken(required(config, "GOOGLE_SERVICE_ACCOUNT_KEY"))}` },
    requestBody(audio, systemPrompt, { responseSchema: VERTEX_SCHEMA }),
  )
  return parseResponse(data)
}

const base64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

/** Build a signed JWT and exchange it for an access token. */
async function getAccessToken(serviceAccountKey: string): Promise<string> {
  const key = JSON.parse(serviceAccountKey)
  const now = Math.floor(Date.now() / 1000)
  const header = { alg: "RS256", typ: "JWT" }
  const payload = {
    iss: key.client_email,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }
  const unsignedToken = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`

  const pemContents = key.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s/g, "")
  const binaryKey = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0))
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    binaryKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsignedToken),
  )
  const signedToken = `${unsignedToken}.${base64url(String.fromCharCode(...new Uint8Array(signature)))}`

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signedToken,
    }),
  })
  const tokenData = await tokenRes.json()
  if (!tokenData.access_token) {
    throw new Error(`Failed to get access token: ${JSON.stringify(tokenData)}`)
  }
  return tokenData.access_token as string
}
