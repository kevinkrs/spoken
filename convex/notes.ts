import { getAuthUserId } from "@convex-dev/auth/server"
import { ConvexError, v } from "convex/values"
import type { Doc } from "./_generated/dataModel"
import { mutation, query } from "./_generated/server"

/** Every note function runs as the signed-in user and only sees that user's notes, like RLS on the Supabase table. */
export async function requireUser(ctx: Parameters<typeof getAuthUserId>[0]) {
  const userId = await getAuthUserId(ctx)
  if (userId === null) throw new ConvexError("Not signed in")
  return userId
}

/** The client's `Note` shape (src/types/note.ts). */
const toNote = (note: Doc<"notes">) => ({
  id: note._id as string,
  user_id: note.userId as string,
  title: note.title,
  structured_transcript: note.structured_transcript,
  duration_seconds: note.duration_seconds,
  created_at: note.created_at,
})

/** Newest first. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx)
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_user_created", (q) => q.eq("userId", userId))
      .order("desc")
      .collect()
    return notes.map(toNote)
  },
})

export const insert = mutation({
  args: {
    notes: v.array(
      v.object({
        user_id: v.string(),
        title: v.optional(v.union(v.string(), v.null())),
        structured_transcript: v.string(),
        duration_seconds: v.number(),
        created_at: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx)
    const created_at = new Date().toISOString()
    const inserted = []
    for (const { user_id, ...note } of args.notes) {
      // Like the RLS insert check: a note meant for another account (e.g. after a user switch mid-request) is refused.
      if (user_id !== userId) throw new ConvexError("Note belongs to another user")
      const id = await ctx.db.insert("notes", { created_at, ...note, userId })
      inserted.push(toNote((await ctx.db.get("notes", id))!))
    }
    return inserted
  },
})

/** A missing or foreign note is a no-op, like an RLS-filtered delete. */
export const remove = mutation({
  args: { id: v.id("notes") },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx)
    const note = await ctx.db.get("notes", args.id)
    if (note?.userId === userId) await ctx.db.delete("notes", args.id)
  },
})
