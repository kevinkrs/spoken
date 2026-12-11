import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test"
import { convexTest } from "convex-test"
import { join } from "node:path"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { UPLOAD_TTL_MS } from "./process"
import schema from "./schema"

// The password component imports its argon2id .wasm as a WebAssembly.Module, as the Convex bundler does; Bun would hand back a file path.
Bun.plugin({
  name: "wasm-module",
  setup(build) {
    build.onLoad({ filter: /\.wasm$/ }, async ({ path }) => ({
      exports: { default: new WebAssembly.Module(await Bun.file(path).arrayBuffer()) },
      loader: "object",
    }))
  },
})

// convex-test wants an import.meta.glob-style module map; Bun has no import.meta.glob, so build it with Bun.Glob.
function modules(dir: string) {
  const files = [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: dir })]
    .filter((f) => !f.endsWith(".d.ts") && !f.includes(".test."))
  return Object.fromEntries(files.map((f) => [`./${f}`, () => import(join(dir, f))]))
}

// The components mounted in convex.config.ts. Their test helpers use import.meta.glob too, so register them by path.
const deps = join(import.meta.dir, "../node_modules/@convex-dev")
const components = await Promise.all(
  [
    ["auth", "auth/dist/component"],
    ["authPassword", "auth/dist/components/password"],
    ["authPassword/rateLimiter", "rate-limiter/dist/component"],
    ["authUsername", "auth/dist/components/username"],
  ].map(async ([name, dir]) => ({
    name,
    schema: (await import(join(deps, dir, "schema.js"))).default,
    modules: modules(join(deps, dir)),
  })),
)

function setup() {
  const t = convexTest(schema, modules(import.meta.dir))
  for (const c of components) t.registerComponent(c.name, c.schema, c.modules)
  return t
}

const jwtSubject = (jwt: string) => JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub
type T = ReturnType<typeof setup>

/** Signs up for real and returns an accessor that calls as that session, like a signed-in client. */
async function signUp(t: T, username: string) {
  const result = await t.mutation(api.auth.signUpWithUsernamePassword, { username, password: "correct horse battery" })
  if (result.status !== "complete") throw new Error(`sign-up failed: ${JSON.stringify(result)}`)
  const as = t.withIdentity({ subject: jwtSubject(result.tokens.accessToken) })
  const me = await as.query(api.users.me, {})
  return { as, userId: me!.id as Id<"users"> }
}

const realFetch = globalThis.fetch
let providerCalls = 0
/** Stubs Gemini: `status` 200 returns a note, anything else an error body. */
function stubProvider(status = 200) {
  providerCalls = 0
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input)
    if (!url.includes("generativelanguage.googleapis.com")) throw new Error(`Unexpected fetch ${url}`)
    providerCalls++
    const body = status === 200
      ? {
        candidates: [{ content: { parts: [{ text: '{"title":"T","structured_transcript":"- milk"}' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
      }
      : { error: "upstream" }
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
  }) as typeof fetch
}

beforeEach(() => {
  // Convex Auth signs its tokens with this issuer; a deployment sets it, convex-test does not.
  process.env.CONVEX_CLOUD_URL = "https://convex.test"
  process.env.ENABLE_SIGNUP = "true"
  process.env.LLM_PROVIDER = "gemini"
  process.env.GEMINI_API_KEY = "gemini-key"
  process.env.DAILY_NOTE_LIMIT = "2"
  process.env.MAX_AUDIO_MB = "1"
  stubProvider()
})
afterEach(() => {
  globalThis.fetch = realFetch
})

type User = Awaited<ReturnType<typeof signUp>>

/** Stores a file like the upload URL does; `owner` then claims it, as the client does after the POST. */
async function storeAudio(t: T, owner?: User, bytes = 16, type = "audio/webm;codecs=opus") {
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(bytes)], { type })))
  if (owner) await owner.as.mutation(api.process.registerUpload, { storageId })
  return storageId
}

const fileExists = (t: T, storageId: Id<"_storage">) =>
  t.run(async (ctx) => (await ctx.db.system.get("_storage", storageId)) !== null)

const uploadRows = (t: T) => t.run((ctx) => ctx.db.query("uploads").collect())

const requestCount = (t: T, userId: Id<"users">) =>
  t.run(async (ctx) => {
    const rows = await ctx.db.query("usage").withIndex("by_user_period", (q) => q.eq("userId", userId)).collect()
    return rows.find((r) => r.period === new Date().toISOString().slice(0, 10))?.requestCount ?? 0
  })

const note = (userId: string) => ({ user_id: userId, structured_transcript: "- milk", duration_seconds: 3, title: "T" })

test("every function requires a signed-in user, and a signed-out process call still deletes the file", async () => {
  const t = setup()
  const storageId = await storeAudio(t)
  await expect(t.query(api.notes.list, {})).rejects.toThrow("Not signed in")
  await expect(t.mutation(api.notes.insert, { notes: [note("x")] })).rejects.toThrow("Not signed in")
  await expect(t.mutation(api.process.generateUploadUrl, {})).rejects.toThrow("Not signed in")
  await expect(t.mutation(api.process.registerUpload, { storageId })).rejects.toThrow("Not signed in")
  await expect(t.action(api.process.processAudio, { storageId, template: "todo" })).rejects.toThrow("Not signed in")
  expect(providerCalls).toBe(0)
  expect(await fileExists(t, storageId)).toBe(false)
})

test("sign-up stays closed unless ENABLE_SIGNUP=true", async () => {
  const t = setup()
  for (const value of [undefined, "", "false", "1"]) {
    if (value === undefined) delete process.env.ENABLE_SIGNUP
    else process.env.ENABLE_SIGNUP = value
    await expect(signUp(t, "mallory@example.com")).rejects.toThrow("Sign-up is disabled")
  }
  process.env.ENABLE_SIGNUP = "true"
  await signUp(t, "mallory@example.com")
})

test("a user lists and deletes only their own notes; a foreign or missing note is a no-op", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  const bob = await signUp(t, "bob@example.com")
  const [aliceNote] = await alice.as.mutation(api.notes.insert, { notes: [note(alice.userId)] })
  expect(aliceNote).toMatchObject({ ...note(alice.userId), user_id: alice.userId })
  const id = aliceNote.id as Id<"notes">

  expect(await bob.as.query(api.notes.list, {})).toEqual([])
  await bob.as.mutation(api.notes.remove, { id })
  expect(await alice.as.query(api.notes.list, {})).toHaveLength(1)

  await alice.as.mutation(api.notes.remove, { id })
  expect(await alice.as.query(api.notes.list, {})).toEqual([])
  await alice.as.mutation(api.notes.remove, { id })
})

test("refuses notes whose user_id is not the signed-in user", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  const bob = await signUp(t, "bob@example.com")
  await expect(bob.as.mutation(api.notes.insert, { notes: [note(bob.userId), note(alice.userId)] })).rejects.toThrow(
    "Note belongs to another user",
  )
  expect(await bob.as.query(api.notes.list, {})).toEqual([])
  expect(await alice.as.query(api.notes.list, {})).toEqual([])
})

test("lists notes newest first and keeps a given created_at", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  await alice.as.mutation(api.notes.insert, {
    notes: [{ ...note(alice.userId), title: "old", created_at: "2026-01-01T00:00:00Z" }, { ...note(alice.userId), title: "new" }],
  })
  const titles = (await alice.as.query(api.notes.list, {})).map((n) => n.title)
  expect(titles).toEqual(["new", "old"])
})

test("processes audio, records usage and deletes the file and its upload row", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  const storageId = await storeAudio(t, alice)

  const result = await alice.as.action(api.process.processAudio, { storageId, template: "meeting" })

  expect(result).toEqual({ title: "T", structured_transcript: "- milk" })
  expect(await fileExists(t, storageId)).toBe(false)
  expect(await uploadRows(t)).toEqual([])
  const usage = await t.run((ctx) => ctx.db.query("usage").collect())
  expect(usage).toMatchObject([{ userId: alice.userId, requestCount: 1, inputTokens: 10, outputTokens: 5 }])
})

test("a user can neither claim, process nor delete another user's upload", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  const bob = await signUp(t, "bob@example.com")
  const storageId = await storeAudio(t, alice)

  await expect(bob.as.mutation(api.process.registerUpload, { storageId })).rejects.toThrow("Missing audio")
  await expect(bob.as.action(api.process.processAudio, { storageId, template: "todo" })).rejects.toThrow(
    "Missing audio",
  )
  expect(providerCalls).toBe(0)
  expect(await fileExists(t, storageId)).toBe(true)
  expect(await uploadRows(t)).toMatchObject([{ storageId, userId: alice.userId }])
  expect(await requestCount(t, bob.userId)).toBe(0)

  await alice.as.action(api.process.processAudio, { storageId, template: "todo" })
  expect(await fileExists(t, storageId)).toBe(false)
})

test("unprocessed uploads older than an hour are deleted with their rows", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  const old = await storeAudio(t, alice)
  const unclaimed = await storeAudio(t)
  setSystemTime(new Date(Date.now() + UPLOAD_TTL_MS + 1000))
  try {
    const fresh = await storeAudio(t, alice)
    expect(await t.mutation(internal.process.deleteStaleUploads, {})).toBe(2)
    expect(await fileExists(t, old)).toBe(false)
    expect(await fileExists(t, unclaimed)).toBe(false)
    expect(await fileExists(t, fresh)).toBe(true)
    expect(await uploadRows(t)).toMatchObject([{ storageId: fresh }])
  } finally {
    setSystemTime()
  }
})

test("rejects unknown templates without charging", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  for (const template of ["nope", "__proto__", "toString"]) {
    const storageId = await storeAudio(t, alice)
    await expect(alice.as.action(api.process.processAudio, { storageId, template })).rejects.toThrow("Unknown template")
    expect(await fileExists(t, storageId)).toBe(false)
  }
  expect(await requestCount(t, alice.userId)).toBe(0)
  expect(providerCalls).toBe(0)
})

test("rejects audio over MAX_AUDIO_MB and non-audio types without charging", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  const big = await storeAudio(t, alice, 1024 * 1024 + 1)
  await expect(alice.as.action(api.process.processAudio, { storageId: big, template: "todo" })).rejects.toThrow(
    "Audio too large",
  )
  const text = await storeAudio(t, alice, 16, "text/plain")
  await expect(alice.as.action(api.process.processAudio, { storageId: text, template: "todo" })).rejects.toThrow(
    "Unsupported audio type",
  )
  expect(await fileExists(t, big)).toBe(false)
  expect(await fileExists(t, text)).toBe(false)
  expect(await requestCount(t, alice.userId)).toBe(0)
  expect(providerCalls).toBe(0)
})

test("enforces DAILY_NOTE_LIMIT per user and per UTC day", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  const bob = await signUp(t, "bob@example.com")
  // A full quota from yesterday does not count today.
  await t.run((ctx) =>
    ctx.db.insert("usage", { userId: alice.userId, period: "2000-01-01", requestCount: 2, inputTokens: 0, outputTokens: 0 })
  )

  for (let i = 0; i < 2; i++) {
    await alice.as.action(api.process.processAudio, { storageId: await storeAudio(t, alice), template: "todo" })
  }
  stubProvider()
  const storageId = await storeAudio(t, alice)
  await expect(alice.as.action(api.process.processAudio, { storageId, template: "todo" })).rejects.toThrow(
    "Daily note limit reached",
  )
  expect(providerCalls).toBe(0)
  expect(await fileExists(t, storageId)).toBe(false)
  expect(await requestCount(t, alice.userId)).toBe(2)

  await bob.as.action(api.process.processAudio, { storageId: await storeAudio(t, bob), template: "todo" })
  expect(await requestCount(t, bob.userId)).toBe(1)
})

test("fails closed on a bad DAILY_NOTE_LIMIT", async () => {
  const t = setup()
  const alice = await signUp(t, "alice@example.com")
  process.env.DAILY_NOTE_LIMIT = "lots"
  await expect(alice.as.action(api.process.processAudio, { storageId: await storeAudio(t, alice), template: "todo" }))
    .rejects.toThrow("Note processing failed")
  expect(providerCalls).toBe(0)
})

for (const status of [500, 429]) {
  test(`refunds the quota and deletes the file when the provider returns ${status}`, async () => {
    const t = setup()
    const alice = await signUp(t, "alice@example.com")
    stubProvider(status)
    const storageId = await storeAudio(t, alice)
    await expect(alice.as.action(api.process.processAudio, { storageId, template: "todo" })).rejects.toThrow(
      "Note processing failed",
    )
    expect(providerCalls).toBe(1)
    expect(await requestCount(t, alice.userId)).toBe(0)
    expect(await fileExists(t, storageId)).toBe(false)
  })
}
