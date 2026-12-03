import { defineConfig } from "prisma/config";

loadLocalEnvironment();

function loadLocalEnvironment() {
  try {
    process.loadEnvFile("../.env");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: { url: process.env.DATABASE_URL },
});
