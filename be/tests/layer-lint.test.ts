import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, test } from "vitest";

/**
 * ADR-0004 레이어 의존 방향을 lint가 강제하는지 검증한다(#158).
 * 레이어마다 위반 import를 넣은 가상 파일을 ESLint에 넘겨, 실패하는지와 안내 문구를 확인한다.
 * 파일은 디스크에 만들지 않고 lintText로 검사한다. 파일 경로가 규칙의 적용 레이어를 정한다.
 */

const eslint = new ESLint({
  cwd: fileURLToPath(new URL("..", import.meta.url)),
});

async function lint(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((m) => m.severity === 2);
}

const adr = /ADR-0004/;

/** 도메인 레이어(결정론적 판단 엔진): src/policies, src/entity */
const domainFiles = ["src/policies/example.ts", "src/entity/example.ts"];

const domainViolations: [string, string][] = [
  ["Express", `import express from "express";`],
  ["Express 하위 경로", `import { Router } from "express/lib/router";`],
  ["swagger-ui-express", `import swagger from "swagger-ui-express";`],
  ["Express 타입", `import type { Request } from "@types/express";`],
  ["Prisma 클라이언트", `import { PrismaClient } from "@prisma/client";`],
  [
    "Prisma 생성 클라이언트",
    `import { Prisma } from "../generated/prisma/client.js";`,
  ],
  [
    "데이터 접근(repositories)",
    `import { repo } from "../repositories/mysql.js";`,
  ],
  ["데이터 접근(clients)", `import { client } from "../clients/nvidia.js";`],
  ["데이터 접근(loaders)", `import { load } from "../loaders/policy.js";`],
  [
    "애플리케이션(services)",
    `import { svc } from "../services/policy-catalog.js";`,
  ],
  ["표현(api)", `import { route } from "../api/assessments.js";`],
  ["표현(dto)", `import { dto } from "../dto/assessment.dto.js";`],
  ["표현(middlewares)", `import { mw } from "../middlewares/auth.js";`],
  ["표현(app)", `import { app } from "../app.js";`],
  ["파일 접근(node:fs)", `import { readFileSync } from "node:fs";`],
  ["파일 접근(fs/promises)", `import { readFile } from "fs/promises";`],
  ["네트워크(node:https)", `import https from "node:https";`],
  ["네트워크(undici)", `import { fetch } from "undici";`],
  ["동적 import(Express)", `export const load = () => import("express");`],
  [
    "동적 import(템플릿 리터럴)",
    "export const load = () => import(`../repositories/mysql.js`);",
  ],
];

describe.each(domainFiles)("도메인 레이어 %s", (filePath) => {
  test.each(domainViolations)(
    "%s를 import하면 lint가 실패한다",
    async (_name, code) => {
      const errors = await lint(filePath, code);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.map((e) => e.message).join("\n")).toMatch(adr);
    }
  );

  test("같은 레이어와 순수 라이브러리 import는 통과한다", async () => {
    const errors = await lint(
      filePath,
      `import { z } from "zod";\nimport { x } from "./other.js";\nimport { y } from "../entity/regulation.js";\nexport const v = [z, x, y];`
    );
    expect(errors).toEqual([]);
  });
});

/** 애플리케이션 레이어: src/services는 표현 레이어와 Express를 import하지 못한다. */
const applicationViolations: [string, string][] = [
  ["Express", `import express from "express";`],
  ["swagger-ui-express", `import swagger from "swagger-ui-express";`],
  ["표현(api)", `import { route } from "../api/assessments.js";`],
  ["표현(dto)", `import { dto } from "../dto/assessment.dto.js";`],
  ["표현(middlewares)", `import { mw } from "../middlewares/auth.js";`],
  ["표현(app)", `import { app } from "../app.js";`],
  [
    "동적 import(DTO)",
    `export const load = () => import("../dto/assessment.dto.js");`,
  ],
  [
    "동적 import(템플릿 리터럴)",
    "export const load = () => import(`../api/assessments.js`);",
  ],
];

describe("애플리케이션 레이어 src/services", () => {
  const filePath = "src/services/example.ts";

  test.each(applicationViolations)(
    "%s를 import하면 lint가 실패한다",
    async (_name, code) => {
      const errors = await lint(filePath, code);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.map((e) => e.message).join("\n")).toMatch(adr);
    }
  );

  test("도메인·데이터 접근 레이어 import는 통과한다", async () => {
    const errors = await lint(
      filePath,
      `import { a } from "../entity/assessment.js";\nimport { b } from "../policies/assessment.js";\nimport { c } from "../repositories/mysql.js";\nexport const v = [a, b, c];`
    );
    expect(errors).toEqual([]);
  });
});

describe("규칙이 적용되지 않는 레이어", () => {
  test("표현 레이어(api)는 Express와 서비스를 import할 수 있다", async () => {
    const errors = await lint(
      "src/api/example.ts",
      `import express from "express";\nimport { svc } from "../services/policy-catalog.js";\nexport const v = [express, svc];`
    );
    expect(errors).toEqual([]);
  });

  test("데이터 접근 레이어(repositories)는 Prisma를 import할 수 있다", async () => {
    const errors = await lint(
      "src/repositories/example.ts",
      `import { PrismaClient } from "@prisma/client";\nexport const v = PrismaClient;`
    );
    expect(errors).toEqual([]);
  });
});
