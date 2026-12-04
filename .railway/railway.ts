import { defineRailway, project, service } from "railway/iac";

export const partial = "database-migrations";

export default defineRailway(() => {
  const databaseMigrations = service("database-migrations", {
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "database/Dockerfile",
    },
    preDeploy: "node /app/database/src/migrate.ts",
    deploy: { preDeployTimeoutSeconds: 120 },
    start: "sleep infinity",
  });

  return project("quality-engineering-lab", {
    variables: { managed: false },
    resources: [databaseMigrations],
  });
});
