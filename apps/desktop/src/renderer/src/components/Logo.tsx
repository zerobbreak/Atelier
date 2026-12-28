export function Logo({ size = 28, decorative = false }: { size?: number; decorative?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": "Atelier" })}
    >
      <rect width="28" height="28" rx="8" fill="#1D1C19" />
      <circle cx="19" cy="9" r="3.5" fill="#D2562B" />
      <path
        d="M7 21 L13 8 L19 21"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
