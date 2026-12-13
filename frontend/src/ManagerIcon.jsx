const icons = {
  cards: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list: 'M3 5h1m-1 7h1m-1 7h1M9 5h12M9 12h12M9 19h12',
  home: 'M3 10 12 2l9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  machines: 'M5 2h14a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm2 4h6m4 0h.1M17 14a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-10 0c3-3 6 3 10 0',
  building: 'M3 22V7h5V2h9v5h4v15h-7v-4h-4v4H3Zm4-12v1m5-1v1m5-1v1M7 14v1m5-1v1m5-1v1M11 6h.1M14 6h.1',
  reports: 'M2 21h20M3 21v-8h4v8m3 0V8h4v13m3 0V3h4v18',
  user: 'M16.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM3.5 20a6 6 0 0 1 6-6h5a6 6 0 0 1 6 6v1h-17Z',
  plus: 'M5 12h14M12 5v14',
  'chevron-right': 'm9 6 6 6-6 6',
  'chevron-down': 'm6 9 6 6 6-6',
  'arrow-right': 'M3 12h18m-7-7 7 7-7 7',
  close: 'm6 6 12 12M6 18 18 6',
  edit: 'm15 5 4 4M3 21l4.5-1L21 6.5 17.5 3 4 16.5Z',
  trash: 'M3 6h18m-16 0 1 15h12l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  wrench: 'M21 5.5 17 10l-3-1-1-3 4.5-4A6.5 6.5 0 0 0 9 10L2.8 17a2.8 2.8 0 0 0 4 4L14 14.5A6.5 6.5 0 0 0 21 5.5ZM5 19h.1',
  check: 'm4 12 5 5L20 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  calendar: 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 6h18M8 2v4m8-4v4',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 16v-5m0-3h.01',
  alert: 'M12 3 2 20h20L12 3Zm0 7v4m0 3h.01',
  megaphone: 'M10 8H5a3 3 0 0 0-3 3v1a3 3 0 0 0 3 3h5l9 4V4l-9 4Zm0 0v7m-5 0 1.5 6h4L9 15m13-5v3',
  gift: 'M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8H8a3 3 0 1 1 3-3zM12 8h4a3 3 0 1 0-3-3z',
  download: 'M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5',
}

export default function ManagerIcon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[name]} />
    </svg>
  )
}
