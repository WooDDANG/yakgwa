import { defineConfig } from "prisma/config";
import { loadLocalEnvironment } from "./prisma-env.js";

loadLocalEnvironment();

export default defineConfig({
  schema: "prisma/debug/schema.prisma",
  datasource: { url: process.env.DEBUG_DATABASE_URL },
});
