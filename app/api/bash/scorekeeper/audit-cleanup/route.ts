import { lt, sql } from "drizzle-orm"
import { db, schema } from "@/lib/db"

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return new Response(null, { status: 401 })
  await db.delete(schema.scorekeeperSessionAudit).where(lt(schema.scorekeeperSessionAudit.recordedAt, sql`now() - interval '14 days'`))
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
}
