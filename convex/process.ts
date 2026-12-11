import { getAuthUserId } from "@convex-dev/auth/server"
import { ConvexError, v } from "convex/values"
import { isAudioMime, numberEnv } from "../supabase/functions/_shared/limits.ts"
import { processNote } from "../supabase/functions/_shared/providers/index.ts"
import { templatePrompt } from "../supabase/functions/_shared/templates.ts"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { action, internalMutation, internalQuery, mutation, type QueryCtx } from "./_generated/server"
import { requireUser } from "./notes"

// The client build typechecks this file through convex/_generated/api without Node types; Convex provides process.env.
declare const process: { env: Record<string, string | undefined> }
const env = (name: string) => process.env[name]

/** Uploads older than this are deleted by the cron in crons.ts, whether or not they were processed. */
export const UPLOAD_TTL_MS = 60 * 60 * 1000

export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx)
    return await ctx.storage.generateUploadUrl()
  },
})

const uploadOf = (ctx: Pick<QueryCtx, "db">, storageId: Id<"_storage">) =>
  ctx.db.query("uploads").withIndex("by_storage", (q) => q.eq("storageId", storageId)).unique()

/** Claims a file the caller just uploaded, so only they can process it. */
export const registerUpload = mutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    const userId = await requireUser(ctx)
    const upload = await uploadOf(ctx, storageId)
    if (upload?.userId === userId) return
    if (upload || (await ctx.db.system.get("_storage", storageId)) === null) throw new ConvexError("Missing audio")
    await ctx.db.insert("uploads", { storageId, userId })
  },
})

/** Auth, file metadata and owner for the action, which cannot read them directly. */
export const audioInfo = internalQuery({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => ({
    userId: await getAuthUserId(ctx),
    file: await ctx.db.system.get("_storage", storageId),
    ownerId: (await uploadOf(ctx, storageId))?.userId ?? null,
  }),
})

/**
 * Deletes the file and its upload row, unless another user claimed it.
 * An unclaimed file (no row yet) has no owner to protect and is deleted.
 */
export const discardUpload = internalMutation({
  args: { storageId: v.id("_storage"), userId: v.union(v.id("users"), v.null()) },
  handler: async (ctx, { storageId, userId }) => {
    const upload = await uploadOf(ctx, storageId)
    if (upload && upload.userId !== userId) return
    if (upload) await ctx.db.delete("uploads", upload._id)
    if (await ctx.db.system.get("_storage", storageId)) await ctx.storage.delete(storageId)
  },
})

/** Hourly (crons.ts): deletes recordings left behind by a client that never processed them or an action that crashed. */
export const deleteStaleUploads = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - UPLOAD_TTL_MS
    const files = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
      .take(500)
    for (const file of files) {
      const upload = await uploadOf(ctx, file._id)
      if (upload) await ctx.db.delete("uploads", upload._id)
      await ctx.storage.delete(file._id)
    }
    return files.length
  },
})

/**
 * Adds to the user's usage row for `period`, like the record_note_usage RPC; requestCount never goes below 0.
 * A charge (requests > 0) over `limit` throws, and the transaction leaves the row as it was.
 */
export const recordUsage = internalMutation({
  args: {
    userId: v.id("users"),
    period: v.string(),
    requests: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, period, requests, inputTokens, outputTokens, limit }) => {
    const row = await ctx.db
      .query("usage")
      .withIndex("by_user_period", (q) => q.eq("userId", userId).eq("period", period))
      .unique()
    const requestCount = Math.max(0, (row?.requestCount ?? 0) + requests)
    if (limit !== undefined && requests > 0 && requestCount > limit) throw new ConvexError("Daily note limit reached")
    const totals = {
      requestCount,
      inputTokens: (row?.inputTokens ?? 0) + inputTokens,
      outputTokens: (row?.outputTokens ?? 0) + outputTokens,
    }
    if (row) await ctx.db.patch("usage", row._id, totals)
    else await ctx.db.insert("usage", { userId, period, ...totals })
  },
})

function toBase64(bytes: Uint8Array): string {
  let binary = ""
  // Chunked, because String.fromCharCode(...bytes) overflows the call stack on large files.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/** Mirrors supabase/functions/process-note/handler.ts; the audio comes from file storage instead of the request body. */
export const processAudio = action({
  args: { storageId: v.id("_storage"), template: v.string() },
  handler: async (ctx, { storageId, template }) => {
    const { userId, file, ownerId } = await ctx.runQuery(internal.process.audioInfo, { storageId })
    // Fixed per request, so a refund or token record after UTC midnight lands on the day that was charged.
    const period = new Date().toISOString().slice(0, 10)
    let refund: (() => Promise<unknown>) | undefined

    try {
      if (userId === null) throw new ConvexError("Not signed in")
      // Someone else's upload looks the same as a missing one.
      if (file === null || ownerId !== userId) throw new ConvexError("Missing audio")
      const systemPrompt = templatePrompt(template)
      if (!systemPrompt) throw new ConvexError("Unknown template")
      const mimeType = file.contentType ?? ""
      if (!isAudioMime(mimeType)) throw new ConvexError("Unsupported audio type")
      if (file.size > numberEnv(env, "MAX_AUDIO_MB", 10) * 1024 * 1024) throw new ConvexError("Audio too large")

      const usage = (requests: number, inputTokens = 0, outputTokens = 0, limit?: number) =>
        ctx.runMutation(internal.process.recordUsage, { userId, period, requests, inputTokens, outputTokens, limit })
      await usage(1, 0, 0, numberEnv(env, "DAILY_NOTE_LIMIT", 30))
      refund = () => usage(-1)

      const blob = await ctx.storage.get(storageId)
      if (blob === null) throw new ConvexError("Missing audio")
      const result = await processNote(
        env,
        { base64: toBase64(new Uint8Array(await blob.arrayBuffer())), mimeType },
        systemPrompt,
      )

      try {
        await usage(0, result.inputTokens, result.outputTokens)
      } catch (err) {
        console.error("Failed to record token usage:", err)
      }
      return result.note
    } catch (err) {
      // Best effort: gives back the slot taken by a request that produced no note.
      await refund?.().catch((refundErr) => console.error("Failed to refund note quota:", refundErr))
      if (err instanceof ConvexError) throw err
      console.error("processAudio failed:", err)
      throw new ConvexError("Note processing failed")
    } finally {
      await ctx.runMutation(internal.process.discardUpload, { storageId, userId })
        .catch((err) => console.error("Failed to delete audio:", err))
    }
  },
})
