export function BrandMark({ size = 34 }: { size?: number }) {
  const height = Math.round((size * 36) / 38);
  return (
    <svg
      viewBox="0 0 38 36"
      width={size}
      height={height}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M1 15 10 10V29L1 34Z" fill="#8671F5" />
      <path d="M13.4 9 22.5 4V26L13.4 31Z" fill="#AE9AFF" />
      <path d="M25.9 4.9 35 0V22L25.9 27Z" fill="#CDBFFF" />
    </svg>
  );
}

export function GoldMark({ size = 42 }: { size?: number }) {
  return (
    <svg viewBox="0 0 36 36" width={size} height={size} aria-hidden="true" className="shrink-0">
      <circle cx="18" cy="18" r="18" fill="#684827" />
      <path
        d="M4 25 7 18h8l3 7zM18 25l3-7h8l3 7zM11 16l3-7h8l3 7z"
        fill="#ee9f18"
        stroke="#ffda68"
        strokeLinejoin="round"
      />
      <path
        fill="#ffe291"
        d="m5 24 2.5-5.5h6L11 24zm14 0 2.5-5.5h6L25 24zm-7-9 2.5-5.5h6L18 15z"
      />
    </svg>
  );
}
