import { cronJobs } from "convex/server"
import { internal } from "./_generated/api"

const crons = cronJobs()

crons.interval("delete stale uploads", { hours: 1 }, internal.process.deleteStaleUploads)

export default crons
