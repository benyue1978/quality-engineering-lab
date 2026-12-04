import pg from "pg";

export async function withDatabaseClient<T>(operation: (client: pg.Client) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required.");
  }

  try {
    const client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 30_000,
    });

    try {
      await client.connect();
      return await operation(client);
    } finally {
      await client.end();
    }
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    const reason = typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : "unknown";
    throw new Error(`Database operation failed (${reason}). Check connectivity, credentials, and schema permissions.`);
  }
}
