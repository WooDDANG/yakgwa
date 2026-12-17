import { useId } from "react";
import "./moon.css";

export default function ThemeToggle({
  dark,
  onToggle,
}: {
  dark: boolean;
  onToggle: () => void;
}) {
  const maskId = useId();
  return (
    <button
      className="circle-moon-btn"
      data-motion="none"
      type="button"
      aria-label="다크 모드"
      aria-pressed={dark}
      title={dark ? "라이트 모드로 전환" : "다크 모드로 전환"}
      onClick={onToggle}
    >
      <span className="moon-sky-full"></span>
      <span className="moon-sky-crescent"></span>

      <span className="moon-star moon-star-1"></span>
      <span className="moon-star moon-star-2"></span>
      <span className="moon-star moon-star-3"></span>

      <svg className="moon-svg" viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <mask id={maskId}>
            <rect width="24" height="24" fill="white" />
            <circle
              className="moon-cutout"
              cx="34"
              cy="-4"
              r="8.8"
              fill="black"
            />
          </mask>
        </defs>
        <g mask={"url(#" + maskId + ")"}>
          <circle cx="12" cy="12" r="9.5" fill="#e6ebf2" />
          <g className="moon-craters" fill="#98a3b5" opacity="0.55">
            <circle cx="9" cy="9" r="2.2" />
            <circle cx="14.5" cy="14" r="1.6" />
            <circle cx="13.5" cy="8" r="1.1" />
          </g>
        </g>
      </svg>

      <span className="moon-texture-overlay"></span>
      <span className="moon-inner-shadow"></span>
    </button>
  );
}
