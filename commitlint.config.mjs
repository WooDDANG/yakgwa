export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    // 한국어 설명에 영문 고유명사(Yakgwa, Prisma, CI 등)가 올 수 있어 대소문자 제한을 해제한다.
    "subject-case": [0],
  },
};
