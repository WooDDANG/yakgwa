import { Link } from "react-router";

function AboutPage() {
  return (
    <div className="grid gap-8">
      <header>
        <h1>약과 소개</h1>
        <p>해외여행 전, 챙겨갈 약을 함께 확인해요.</p>
      </header>
      <section aria-labelledby="about-service-title">
        <h2 id="about-service-title" className="m-0 mb-3 text-xl/normal">
          여행 준비에 필요한 의약품 정보
        </h2>
        <p>
          약과는 한국에서 출발하는 개인 여행자를 위해 의약품 성분과 방문 국가별
          반출입 규정을 대조해 사전 확인 참고 정보를 제공하는 서비스입니다.
        </p>
      </section>
      <div>
        <Link
          className="inline-flex min-h-11 items-center rounded-lg bg-teal px-5 py-2.5 font-semibold text-white no-underline hover:bg-[color-mix(in_srgb,var(--color-teal)_90%,black)] focus-visible:outline-teal"
          to="/"
        >
          메인으로 이동
        </Link>
      </div>
    </div>
  );
}

export default AboutPage;
