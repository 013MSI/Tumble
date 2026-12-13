export default function MachineIcon({ type }) {
  const washer = type === 'washer'
  return (
    <svg className="machine-icon" data-type={type} viewBox="0 0 48 48" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 42v2m22-2v2" strokeWidth="3" />
      <rect x="9" y="4" width="30" height="38" rx="5" fill={washer ? '#effafa' : '#fffcf1'} />
      <path d="M9 14h30M14 9h7" />
      <circle cx="29" cy="9" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="34" cy="9" r="1.35" fill="currentColor" stroke="none" />
      {washer ? (
        <g className="washer-drum">
          <circle cx="24" cy="27.5" r="10" fill="#b5dde0" />
          <path d="M14 28q5-4 10 0t10 0a10 10 0 0 1-20 0Z" fill="#71b7bc" />
          <path d="M18 24q1.5-3 5-3.5" stroke="white" strokeWidth="2.4" />
          <circle cx="28" cy="25" r="1.5" stroke="none" fill="white" />
        </g>
      ) : (
        <>
          <rect x="14" y="18.5" width="20" height="18.5" rx="4.5" fill="#f6d995" />
          <path className="dryer-heat" d="M21 32c-4-4 4-5 0-9m6 9c-4-4 4-5 0-9" />
        </>
      )}
    </svg>
  )
}
