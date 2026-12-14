import createMySQLStore from "express-mysql-session";
import session from "express-session";
import type { ServerConfig } from "../config/env.js";

const MySQLStore = createMySQLStore(session);
// 운영은 env.ts가 키를 필수로 막는다. 개발에서 키가 없으면 재시작(tsx watch 포함)마다 로그인이 풀리지 않게 고정 값을 쓴다.
const developmentSecret =
  "yakgwa-development-session-secret-not-for-production";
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
    secret: config.ASSESSMENT_SESSION_SECRET ?? developmentSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: config.NODE_ENV === "production",
      maxAge: sessionAge,
      path: "/api",
    },
  });
  return { middleware, close: () => store.close() };
}
