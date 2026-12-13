export default function MachineIcon({ type }) {
  return (
    <svg className="machine-icon" data-type={type} viewBox="0 0 48 48" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="10" y="5" width="28" height="37" rx="3.5" />
      <path d="M10 15h28M15 10h6" />
      <circle cx="32" cy="10" r="1" fill="currentColor" />
      {type === 'washer' ? (
        <g className="washer-drum">
          <circle cx="24" cy="27.5" r="8.5" />
          <path d="M16 28q4-4 8 0t8 0" />
        </g>
      ) : (
        <>
          <rect x="15" y="19" width="18" height="17" rx="4" />
          <path className="dryer-heat" d="M21 31c-3-3 3-4 0-7m6 7c-3-3 3-4 0-7" />
        </>
      )}
    </svg>
  )
}
