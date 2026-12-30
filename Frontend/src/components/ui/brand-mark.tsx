export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 40 40"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id="ct-aurum-logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#fff2ba" />
          <stop offset="1" stopColor="#eca440" />
        </linearGradient>
      </defs>
      <g fill="url(#ct-aurum-logo-g)">
        <path d="M2 18 11 13v19l-9 5z" />
        <path d="M15 11 24 6v23l-9 5z" />
        <path d="M28 5 37 0v22l-9 5z" />
      </g>
    </svg>
  );
}

export function GoldMark({ size = 44 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id="ct-gold-bg" x1=".1" y1=".1" x2=".8" y2="1">
          <stop stopColor="#735229" />
          <stop offset="1" stopColor="#332416" />
        </linearGradient>
        <linearGradient id="ct-gold-front" x1="0" y1="0" x2="1" y2=".1">
          <stop stopColor="#e99e2f" />
          <stop offset=".25" stopColor="#f9c257" />
          <stop offset=".64" stopColor="#ffe28c" />
          <stop offset="1" stopColor="#f8b93e" />
        </linearGradient>
        <linearGradient id="ct-gold-top" x1="0" y1=".5" x2="1" y2=".5">
          <stop stopColor="#ffcf6a" />
          <stop offset=".6" stopColor="#fff0ba" />
          <stop offset="1" stopColor="#fff0ba" />
        </linearGradient>
        <g id="ct-gold-bar" strokeWidth=".45" strokeLinejoin="round">
          <path d="M1 16 5 5h15l3 11Z" fill="url(#ct-gold-front)" stroke="#f9ce6a" />
          <path d="m5 5 5-4h14l-4 4Z" fill="url(#ct-gold-top)" stroke="#fff2bc" />
          <path d="m20 5 4-4 3 10-4 5Z" fill="#c7811c" stroke="#efaa3b" />
        </g>
      </defs>
      <circle cx="32" cy="32" r="31" fill="url(#ct-gold-bg)" stroke="#926936" />
      <use href="#ct-gold-bar" x="6" y="31" />
      <use href="#ct-gold-bar" x="30" y="31" />
      <use href="#ct-gold-bar" x="18" y="15" />
    </svg>
  );
}
