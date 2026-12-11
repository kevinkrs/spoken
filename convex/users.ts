import { getAuthUserId } from "@convex-dev/auth/server"
import { ConvexError, v } from "convex/values"
import { components } from "./_generated/api"
import { internalMutation, query } from "./_generated/server"

// The client build typechecks this file through convex/_generated/api without Node types; Convex provides process.env.
declare const process: { env: Record<string, string | undefined> }

export const createUser = internalMutation({
  args: { method: v.object({ name: v.literal("usernamePassword"), profile: v.object({}) }) },
  returns: v.id("users"),
  handler: async (ctx) => {
    // Convex Auth has no switch that closes sign-up, so the deployment keeps it closed unless ENABLE_SIGNUP=true.
    if (process.env.ENABLE_SIGNUP !== "true") throw new ConvexError("Sign-up is disabled")
    return await ctx.db.insert("users", {})
  },
})

/** The signed-in user in the client's `User` shape; the username is the email typed at sign-up. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) return null
    const username = await ctx.runQuery(components.authUsername.public.getUsername, { userId })
    return { id: userId as string, email: username ?? undefined }
  },
})
