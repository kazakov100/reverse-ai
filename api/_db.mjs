// The database of the usage-count endpoints (api/v1/): Neon Postgres over HTTP, opened on first use from
// DATABASE_URL (Vercel → Storage → Neon sets it). Files starting with _ in api/ are not routes on Vercel.
// The driver is imported dynamically so the tests run without it installed.
let sql = null;

/** A tagged-template `sql` function, or null when DATABASE_URL is not set (the endpoints then answer 503). */
export async function getSql() {
  if (!process.env.DATABASE_URL) return null;
  if (!sql) {
    const { neon } = await import('@neondatabase/serverless');
    sql = neon(process.env.DATABASE_URL);
  }
  return sql;
}

/** For tests only: use this fake `sql` instead of Neon (null goes back to Neon). */
export function setSql(fake) { sql = fake; }
