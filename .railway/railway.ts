import { defineRailway, project, service } from "railway/iac";

export const partial = "application-deployment";

export default defineRailway(() => {
  const backend = service("backend", {
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "backend/Dockerfile",
    },
    healthcheck: "/api/health",
    healthcheckTimeout: 90,
    preDeploy: "",
    replicas: { "asia-southeast1-eqsg3a": 1 },
  });

  const databaseMigrations = service("database-migrations", {
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "database/Dockerfile",
    },
    deploy: { restartPolicyType: "NEVER" },
    start: "node /app/database/src/migrate.ts && node /app/database/src/provision-demo-users.ts",
  });

  return project("quality-engineering-lab", {
    variables: { managed: false },
    resources: [backend, databaseMigrations],
  });
});
