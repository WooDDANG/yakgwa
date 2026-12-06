import { defineConfig } from "prisma/config";
import { loadLocalEnvironment } from "./prisma-env.js";

loadLocalEnvironment();

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: { url: process.env.DATABASE_URL },
});
