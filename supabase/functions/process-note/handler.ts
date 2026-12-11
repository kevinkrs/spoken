import { createClient } from "@supabase/supabase-js"
import { processNote, providerConfig } from "../_shared/providers/index.ts"
import { TEMPLATES } from "../_shared/templates.ts"

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } })

/** Throws on a non-numeric or negative value, so a bad config fails closed instead of disabling the check. */
function numberEnv(name: string, fallback: number): number {
  const raw = Deno.env.get(name) || String(fallback)
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number (got ${raw})`)
  return value
}

/** Reads the body as text up to maxBytes; returns null and cancels the stream once it passes the cap. */
async function readCapped(req: Request, maxBytes: number): Promise<string | null> {
  if (!req.body) return ""
  const reader = req.body.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS })

  const token = req.headers.get("Authorization")?.replace(/^Bearer /, "")
  if (!token) return json({ error: "Missing authorization" }, 401)

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    const { data: { user }, error: authError } = await supabase.auth.getUser(token)
    if (authError || !user) return json({ error: "Unauthorized" }, 401)

    const maxBytes = numberEnv("MAX_AUDIO_MB", 10) * 1024 * 1024
    // Base64 adds a third; reject oversized bodies before parsing them.
    const maxBodyBytes = maxBytes * 1.4
    if (Number(req.headers.get("Content-Length") ?? 0) > maxBodyBytes) {
      return json({ error: "Audio too large" }, 413)
    }
    // Content-Length can be missing (chunked) or lie, so the read itself stops at the cap.
    const text = await readCapped(req, maxBodyBytes)
    if (text === null) return json({ error: "Audio too large" }, 413)

    let body
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
    const { audio_base64, mime_type, template = "todo" } = body ?? {}
    if (typeof audio_base64 !== "string" || !audio_base64 || typeof mime_type !== "string") {
      return json({ error: "Missing required fields" }, 400)
    }
    if (typeof template !== "string" || !Object.hasOwn(TEMPLATES, template)) {
      return json({ error: "Unknown template" }, 400)
    }
    if (!/^audio\/[\w.+-]+(;.*)?$/.test(mime_type)) {
      return json({ error: "Unsupported audio type" }, 415)
    }
    if (audio_base64.length * 0.75 > maxBytes) {
      return json({ error: "Audio too large" }, 413)
    }

    const limit = numberEnv("DAILY_NOTE_LIMIT", 30)
    // Fixed per request, so a refund or token record after UTC midnight lands on the day that was charged.
    const period = new Date().toISOString().slice(0, 10)
    const usage = (requests: number, inputTokens: number, outputTokens: number) =>
      supabase.rpc("record_note_usage", {
        p_user_id: user.id,
        p_period: period,
        p_requests: requests,
        p_input_tokens: inputTokens,
        p_output_tokens: outputTokens,
      })

    // Best effort: gives back the slot taken by a request that produced no note.
    const refund = async () => {
      const { error } = await usage(-1, 0, 0)
      if (error) console.error("Failed to refund note quota:", error)
    }

    const { data: count, error: quotaError } = await usage(1, 0, 0)
    if (quotaError) throw quotaError
    if (count > limit) {
      await refund()
      return json({ error: "Daily note limit reached" }, 429)
    }

    let result
    try {
      result = await processNote(
        providerConfig((name) => Deno.env.get(name)),
        { base64: audio_base64, mimeType: mime_type },
        TEMPLATES[template],
      )
    } catch (err) {
      await refund()
      throw err
    }

    const { error: tokenError } = await usage(0, result.inputTokens, result.outputTokens)
    if (tokenError) console.error("Failed to record token usage:", tokenError)

    return json(result.note)
  } catch (err) {
    console.error("process-note failed:", err)
    return json({ error: "Note processing failed" }, 500)
  }
}
