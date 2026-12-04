import pg from "pg";

export async function withDatabaseClient<T>(operation: (client: pg.Client) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required.");
  }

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
}
