import { randomBytes } from "node:crypto";
import createMySQLStore from "express-mysql-session";
import session from "express-session";
import type { ServerConfig } from "../config/env.js";

const MySQLStore = createMySQLStore(session);
const sessionAge = 30 * 24 * 60 * 60 * 1000;

export function createAssessmentSession(config: ServerConfig) {
  const url = new URL(config.DATABASE_URL);
  const store = new MySQLStore({
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    createDatabaseTable: false,
    expiration: sessionAge,
    schema: { tableName: "assessment_session" },
  });
  const middleware = session({
    store,
    name: "yakgwa.sid",
    secret: config.ASSESSMENT_SESSION_SECRET ?? randomBytes(32).toString("hex"),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: config.NODE_ENV === "production",
      maxAge: sessionAge,
      path: "/api/assessments",
    },
  });
  return { middleware, close: () => store.close() };
}
