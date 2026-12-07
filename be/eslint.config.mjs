import prettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

const httpImports = {
  regex:
    "^(?:@types/)?(?:express(?:-[^/]+)?|swagger-ui-express)(?:/|$)|(?:^|/)(?:api|dto|review|middlewares)(?:/|$)|(?:^|/)app[.][cm]?[jt]sx?$",
  message:
    "ADR-0004에 따라 HTTP 요청·응답 DTO와 Express 처리는 표현 레이어에 둡니다.",
};

function restrictImports(patterns) {
  return {
    "@typescript-eslint/no-restricted-imports": ["error", { patterns }],
    "no-restricted-syntax": [
      "error",
      ...patterns.flatMap(({ regex, message }) => {
        const match = regex.replaceAll("/", "\\/");
        return [
          { selector: `ImportExpression[source.value=/${match}/]`, message },
          {
            selector: `ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=/${match}/]`,
            message,
          },
        ];
      }),
    ],
  };
}

export default [
  { ignores: ["dist/**", "src/generated/**"] },
  ...tseslint.configs.recommended,
  {
    files: ["src/policies/**/*.ts", "src/entity/**/*.ts"],
    rules: restrictImports([
      httpImports,
      {
        regex:
          "(?:^|/)(?:repositories|generated|clients|loaders|services)(?:/|$)|^@prisma/",
        message:
          "ADR-0004에 따라 DB 접근은 저장소에서, 실행 순서 조율은 애플리케이션 레이어에서 처리합니다.",
      },
      {
        regex:
          "^(?:(?:node:)?(?:fs|http2?|https|net|tls|dns|dgram|child_process)|undici|node-fetch)(?:/|$)",
        message:
          "ADR-0004에 따라 파일·네트워크 접근은 외부 adapter에서 처리합니다.",
      },
    ]),
  },
  {
    files: ["src/services/**/*.ts"],
    rules: restrictImports([httpImports]),
  },
  prettier,
];
