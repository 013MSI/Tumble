// The clothes settle behind the basket rim when the cart opens.
export default function LaundryBasket() {
  return (
    <svg className="laundry-basket" viewBox="0 0 108 90" fill="none" aria-hidden="true"
      stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="54" cy="81" rx="39" ry="4" fill="#193b3c" opacity=".1" stroke="none" />
      <g className="folded-laundry">
        <g transform="rotate(-10 42 35)">
          <rect x="21" y="20" width="47" height="15" rx="7.5" fill="#b5dde0" />
          <path d="M49 27h12M31 21v13m5-13v13" />
        </g>
        <rect x="15" y="33" width="56" height="16" rx="8" fill="#d9d9bc" />
        <path d="M22 41h20" />
        <path d="M59 48 68 25l11 4-3 9 8-1a6 6 0 0 1 2 12Z" fill="#f5c5ad" />
        <path d="m67 30 10 4" />
      </g>
      <g className="basket-body">
        <path d="M13 44h82l-8 30a8 8 0 0 1-8 6H29a8 8 0 0 1-8-6Z" fill="#9bcfce" />
        <path d="m29 55 3 14m9-14 2 14m11-14v14m13-14-2 14m14-14-3 14" strokeWidth="4" />
        <rect x="9" y="40" width="90" height="9" rx="4.5" fill="#edf8f6" />
        <path d="M38 40h24v18a3 3 0 0 1-3 3H41a3 3 0 0 1-3-3Z" fill="#ffdb91" />
        <path d="M39 55h22" />
      </g>
      <path className="basket-spark" d="M88 6q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10Z" fill="currentColor" stroke="none" />
      <circle cx="13" cy="20" r="4" fill="#d9eeee" strokeWidth="1.7" />
    </svg>
  )
}
