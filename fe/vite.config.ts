import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// 저장소 루트의 .env 하나를 BE와 함께 쓴다(실행 위치와 무관하게 이 파일 기준으로 찾는다).
const envDir = fileURLToPath(new URL("..", import.meta.url));

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // BE_PORT는 개발 서버 설정에만 쓰고 브라우저 번들에는 노출하지 않는다.
  const { BE_PORT = "3000" } = loadEnv(mode, envDir, "BE_");

  return {
    envDir,
    plugins: [react(), tailwindcss()],
    // 첫 저장 시 지연 로딩된 라이브러리의 최적화로 새로고침되어 조회 결과가 사라지는 것을 막는다.
    optimizeDeps: { include: ["pdfmake/build/pdfmake", "exceljs"] },
    server: {
      // 로컬 개발에서는 /api 요청을 로컬 BE로 넘긴다.
      // 배포 환경은 infra/nginx의 /api/ 프록시가 같은 역할을 한다.
      proxy: {
        "/api/": `http://localhost:${BE_PORT}`,
      },
    },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
    },
  };
});
