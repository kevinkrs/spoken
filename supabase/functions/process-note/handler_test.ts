import { assertEquals } from "jsr:@std/assert@1"
import { handler } from "./handler.ts"

Deno.env.set("SUPABASE_URL", "http://supabase.test")
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service-role")
Deno.env.set("LLM_PROVIDER", "gemini")
Deno.env.set("GEMINI_API_KEY", "gemini-key")
Deno.env.set("DAILY_NOTE_LIMIT", "2")
Deno.env.set("MAX_AUDIO_MB", "1")

const realFetch = globalThis.fetch

/** Stubs Supabase auth, the usage RPC and Gemini. Returns the RPC bodies it received. */
function stubFetch(requestCount: number) {
  const rpcCalls: Record<string, unknown>[] = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const body = input instanceof Request ? await input.text() : init?.body
    const reply = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })

    if (url.endsWith("/auth/v1/user")) return reply({ id: "user-1", aud: "authenticated" })
    if (url.includes("/rest/v1/rpc/record_note_usage")) {
      const args = JSON.parse(String(body))
      rpcCalls.push(args)
      return reply(requestCount)
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      return reply({
        candidates: [{ content: { parts: [{ text: '{"title":"T","structured_transcript":"- milk"}' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
      })
    }
    throw new Error(`Unexpected fetch ${url}`)
  }) as typeof fetch
  return rpcCalls
}

/** Sets Content-Length like a browser fetch with a string body; Deno's Request does not add it. */
const request = (body: unknown, headers: Record<string, string> = { Authorization: "Bearer jwt" }) => {
  const text = JSON.stringify(body)
  return new Request("http://localhost/process-note", {
    method: "POST",
    headers: { ...headers, "Content-Length": String(new TextEncoder().encode(text).length) },
    body: text,
  })
}

const validBody = { audio_base64: btoa("audio"), mime_type: "audio/webm;codecs=opus", template: "todo" }

Deno.test("rejects missing auth", async () => {
  const res = await handler(request(validBody, {}))
  assertEquals(res.status, 401)
})

Deno.test("rejects unknown template", async () => {
  stubFetch(1)
  try {
    for (const template of ["nope", "__proto__", "toString"]) {
      const res = await handler(request({ ...validBody, template }))
      assertEquals(res.status, 400)
      assertEquals(await res.json(), { error: "Unknown template" })
    }
  } finally {
    globalThis.fetch = realFetch
  }
})

Deno.test("rejects non-audio mime type", async () => {
  stubFetch(1)
  try {
    const res = await handler(request({ ...validBody, mime_type: "text/html" }))
    assertEquals(res.status, 415)
  } finally {
    globalThis.fetch = realFetch
  }
})

Deno.test("rejects oversized audio", async () => {
  const rpcCalls = stubFetch(1)
  try {
    const res = await handler(request({ ...validBody, audio_base64: "A".repeat(1.5 * 1024 * 1024) }))
    assertEquals(res.status, 413)
    assertEquals(rpcCalls.length, 0)
  } finally {
    globalThis.fetch = realFetch
  }
})

/** A body with no Content-Length, served in chunks on demand. Counts the bytes pulled. */
function streamRequest(chunks: () => Uint8Array | null) {
  const pulled = { bytes: 0 }
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks()
      if (!chunk) return controller.close()
      pulled.bytes += chunk.byteLength
      controller.enqueue(chunk)
    },
  }, { highWaterMark: 0 })
  const req = new Request("http://localhost/process-note", { method: "POST", headers: { Authorization: "Bearer jwt" }, body })
  return { req, pulled }
}

Deno.test("processes a stream body without Content-Length", async () => {
  stubFetch(1)
  const bytes = new TextEncoder().encode(JSON.stringify(validBody))
  let offset = 0
  const { req } = streamRequest(() => {
    if (offset >= bytes.length) return null
    const chunk = bytes.slice(offset, offset + 16)
    offset += 16
    return chunk
  })
  try {
    const res = await handler(req)
    assertEquals(res.status, 200)
    assertEquals(await res.json(), { title: "T", structured_transcript: "- milk" })
  } finally {
    globalThis.fetch = realFetch
  }
})

Deno.test("stops reading a stream body without Content-Length at the cap", async () => {
  const rpcCalls = stubFetch(1)
  const chunkSize = 64 * 1024
  const cap = 1 * 1024 * 1024 * 1.4 // MAX_AUDIO_MB=1 plus base64 overhead
  // Endless body: only the cap can stop the read.
  const { req, pulled } = streamRequest(() => new Uint8Array(chunkSize).fill(65))
  try {
    const res = await handler(req)
    assertEquals(res.status, 413)
    assertEquals(pulled.bytes <= cap + chunkSize, true, `pulled ${pulled.bytes}`)
    assertEquals(rpcCalls.length, 0)
  } finally {
    globalThis.fetch = realFetch
  }
})

Deno.test("rejects a declared Content-Length over the limit", async () => {
  const rpcCalls = stubFetch(1)
  try {
    const req = request(validBody)
    req.headers.set("Content-Length", String(2 * 1024 * 1024))
    const res = await handler(req)
    assertEquals(res.status, 413)
    assertEquals(rpcCalls.length, 0)
  } finally {
    globalThis.fetch = realFetch
  }
})

Deno.test("rejects requests over the daily limit and gives the slot back", async () => {
  const rpcCalls = stubFetch(3)
  try {
    const res = await handler(request(validBody))
    assertEquals(res.status, 429)
    assertEquals(rpcCalls.map((c) => [c.p_requests, c.p_period]), [[1, rpcCalls[0].p_period], [-1, rpcCalls[0].p_period]])
  } finally {
    globalThis.fetch = realFetch
  }
})

Deno.test("fails closed on invalid limit config", async () => {
  const consoleError = console.error
  console.error = () => {}
  try {
    for (const [name, value] of [["DAILY_NOTE_LIMIT", "abc"], ["DAILY_NOTE_LIMIT", "-1"], ["MAX_AUDIO_MB", "ten"]]) {
      const previous = Deno.env.get(name)!
      const rpcCalls = stubFetch(1)
      Deno.env.set(name, value)
      try {
        const res = await handler(request(validBody))
        assertEquals(res.status, 500)
        assertEquals(rpcCalls.length, 0)
      } finally {
        Deno.env.set(name, previous)
        globalThis.fetch = realFetch
      }
    }
  } finally {
    console.error = consoleError
  }
})

Deno.test("returns the note and records usage", async () => {
  const rpcCalls = stubFetch(1)
  try {
    const res = await handler(request(validBody))
    assertEquals(res.status, 200)
    assertEquals(await res.json(), { title: "T", structured_transcript: "- milk" })
    assertEquals(rpcCalls.map((c) => [c.p_user_id, c.p_requests, c.p_input_tokens, c.p_output_tokens]), [
      ["user-1", 1, 0, 0],
      ["user-1", 0, 10, 5],
    ])
  } finally {
    globalThis.fetch = realFetch
  }
})

/** Makes the Gemini call fail; optionally fails the refund RPC too. Returns the RPC bodies. */
function stubFailingProvider(refundStatus = 200) {
  const rpcCalls = stubFetch(1)
  const stubbed = globalThis.fetch
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes("generativelanguage")) return Promise.resolve(new Response("down", { status: 500 }))
    if (url.includes("record_note_usage") && JSON.parse(String(init?.body)).p_requests === -1 && refundStatus !== 200) {
      rpcCalls.push(JSON.parse(String(init?.body)))
      return Promise.resolve(new Response(JSON.stringify({ message: "db down" }), { status: refundStatus }))
    }
    return stubbed(input, init)
  }) as typeof fetch
  return rpcCalls
}

Deno.test("refunds the quota when processing fails", async () => {
  const rpcCalls = stubFailingProvider()
  const consoleError = console.error
  console.error = () => {}
  try {
    const res = await handler(request(validBody))
    assertEquals(res.status, 500)
    assertEquals(rpcCalls.map((c) => [c.p_requests, c.p_input_tokens, c.p_output_tokens]), [[1, 0, 0], [-1, 0, 0]])
  } finally {
    globalThis.fetch = realFetch
    console.error = consoleError
  }
})

Deno.test("logs a failed refund and still returns 500", async () => {
  const rpcCalls = stubFailingProvider(503)
  const consoleError = console.error
  const logged: unknown[] = []
  console.error = (...args: unknown[]) => logged.push(args[0])
  try {
    const res = await handler(request(validBody))
    assertEquals(res.status, 500)
    assertEquals(rpcCalls.map((c) => c.p_requests), [1, -1])
    assertEquals(logged.includes("Failed to refund note quota:"), true)
  } finally {
    globalThis.fetch = realFetch
    console.error = consoleError
  }
})

/** Fakes the clock: 23:59:59 UTC until the provider is called, 00:00:01 the next day after. */
function midnightDuringProvider() {
  const RealDate = Date
  let afterMidnight = false
  globalThis.Date = class extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      if (args.length) super(...args)
      else super(afterMidnight ? "2026-12-10T00:00:01Z" : "2026-12-09T23:59:59Z")
    }
  } as DateConstructor
  const stubbed = globalThis.fetch
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes("generativelanguage")) afterMidnight = true
    return stubbed(input, init)
  }) as typeof fetch
  return () => (globalThis.Date = RealDate)
}

Deno.test("records usage on the day the request was charged, across UTC midnight", async () => {
  const rpcCalls = stubFetch(1)
  const restoreDate = midnightDuringProvider()
  try {
    const res = await handler(request(validBody))
    assertEquals(res.status, 200)
    assertEquals(rpcCalls.map((c) => [c.p_requests, c.p_period]), [[1, "2026-12-09"], [0, "2026-12-09"]])
  } finally {
    restoreDate()
    globalThis.fetch = realFetch
  }
})

Deno.test("refunds on the day the request was charged, across UTC midnight", async () => {
  const rpcCalls = stubFailingProvider()
  const restoreDate = midnightDuringProvider()
  const consoleError = console.error
  console.error = () => {}
  try {
    const res = await handler(request(validBody))
    assertEquals(res.status, 500)
    assertEquals(rpcCalls.map((c) => [c.p_requests, c.p_period]), [[1, "2026-12-09"], [-1, "2026-12-09"]])
  } finally {
    restoreDate()
    globalThis.fetch = realFetch
    console.error = consoleError
  }
})

Deno.test("hides upstream errors from the client", async () => {
  stubFetch(1)
  const stubbed = globalThis.fetch
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes("generativelanguage")) {
      return Promise.resolve(new Response("secret upstream detail", { status: 500 }))
    }
    return stubbed(input, init)
  }) as typeof fetch
  const consoleError = console.error
  console.error = () => {}
  try {
    const res = await handler(request(validBody))
    assertEquals(res.status, 500)
    assertEquals(await res.json(), { error: "Note processing failed" })
  } finally {
    globalThis.fetch = realFetch
    console.error = consoleError
  }
})
