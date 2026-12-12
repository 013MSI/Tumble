// Tumble's helper: a little washing machine with a face in its porthole and the
// logo's sparkle. Drawn in the app palette (teal outline, light blue body).
export default function AssistantMascot({ size = 40 }) {
  return (
    <svg className="assistant-mascot" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true"
      strokeLinecap="round" strokeLinejoin="round">
      <g className="assistant-mascot-body">
        <g className="assistant-mascot-feet" fill="var(--color-primary)">
          <rect x="21" y="53" width="5" height="5" rx="1.5" />
          <rect x="38" y="53" width="5" height="5" rx="1.5" />
        </g>
        <rect x="13" y="11" width="38" height="44" rx="9" fill="var(--color-blue)"
          stroke="var(--color-primary)" strokeWidth="2.6" />
        <path d="M13 21.5h38" stroke="var(--color-primary)" strokeWidth="2.2" />
        <circle cx="20" cy="16.4" r="1.7" fill="var(--color-primary)" />
        <path d="M26 16.4h8" stroke="var(--color-primary)" strokeWidth="2.4" />
        <circle cx="32" cy="38" r="11.5" fill="var(--color-surface)" stroke="var(--color-primary)" strokeWidth="2.6" />
        <g className="assistant-mascot-eyes" fill="var(--color-primary)">
          <ellipse cx="27.6" cy="36" rx="1.7" ry="2" />
          <ellipse cx="36.4" cy="36" rx="1.7" ry="2" />
        </g>
        <ellipse cx="24.8" cy="40.6" rx="2" ry="1.2" fill="#efb9a6" />
        <ellipse cx="39.2" cy="40.6" rx="2" ry="1.2" fill="#efb9a6" />
        <path d="M29 40.8q3 2.8 6 0" fill="none" stroke="var(--color-primary)" strokeWidth="2" />
      </g>
      {/* The four-point sparkle from the Tumble logo. */}
      <path className="assistant-mascot-sparkle" fill="var(--color-primary)"
        d="M53 2.5q1.1 5.4 6.5 6.5q-5.4 1.1-6.5 6.5q-1.1-5.4-6.5-6.5q5.4-1.1 6.5-6.5Z" />
    </svg>
  )
}
