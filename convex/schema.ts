import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"

export default defineSchema({
  users: defineTable({}),
  notes: defineTable({
    userId: v.id("users"),
    title: v.optional(v.union(v.string(), v.null())),
    structured_transcript: v.string(),
    duration_seconds: v.number(),
    created_at: v.string(),
  }).index("by_user_created", ["userId", "created_at"]),
  // Who uploaded each stored recording; only that user may process it.
  uploads: defineTable({
    storageId: v.id("_storage"),
    userId: v.id("users"),
  }).index("by_storage", ["storageId"]),
  // One row per user and UTC day, like token_usage in the Supabase backend.
  usage: defineTable({
    userId: v.id("users"),
    period: v.string(),
    requestCount: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
  }).index("by_user_period", ["userId", "period"]),
})
