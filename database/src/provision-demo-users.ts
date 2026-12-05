import argon2 from "argon2";
import { withDatabaseClient } from "./connection.ts";

interface DemoUser {
  email: string;
  displayName: string;
  password: string;
}

function readDemoUsers(environment: NodeJS.ProcessEnv): [DemoUser, DemoUser] {
  const values = [
    environment.DEMO_USER_ONE_EMAIL,
    environment.DEMO_USER_ONE_PASSWORD,
    environment.DEMO_USER_TWO_EMAIL,
    environment.DEMO_USER_TWO_PASSWORD,
  ];
  if (values.some((value) => !value)) {
    throw new Error("All four demo-user environment values are required.");
  }

  const [firstEmail, firstPassword, secondEmail, secondPassword] = values as [string, string, string, string];
  const createUser = (email: string, password: string): DemoUser => {
    const normalizedEmail = email.trim().toLowerCase();
    return {
      email: normalizedEmail,
      displayName: normalizedEmail.split("@", 1)[0].slice(0, 100),
      password,
    };
  };
  const users: [DemoUser, DemoUser] = [
    createUser(firstEmail, firstPassword),
    createUser(secondEmail, secondPassword),
  ];

  if (users.some(({ email }) => email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))) {
    throw new Error("Demo-user email values are invalid.");
  }
  if (users[0].email === users[1].email) {
    throw new Error("Demo-user email values must be distinct.");
  }
  if (users.some(({ password }) => password.length < 12 || password.length > 1024) || users[0].password === users[1].password) {
    throw new Error("Demo-user password values must be distinct and between 12 and 1024 characters long.");
  }

  return users;
}

try {
  const users = readDemoUsers(process.env);
  const hashes: string[] = [];
  for (const user of users) {
    hashes.push(await argon2.hash(user.password, { type: argon2.argon2id }));
  }

  await withDatabaseClient(async (client) => {
    await client.query("BEGIN");
    try {
      for (const [index, user] of users.entries()) {
        await client.query(`
          INSERT INTO app_user (email, display_name, password_hash)
          VALUES ($1, $2, $3)
          ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
        `, [user.email, user.displayName, hashes[index]]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });

  console.log("Provisioned two demo users.");
} catch {
  console.error("Could not provision demo users. Check the required environment values and database connection.");
  process.exitCode = 1;
}
