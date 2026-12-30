// Icons share the navigation translation keys in both languages. The adjacent
// text provides the accessible name, including in collapsed Gallery menus.
const icons = {
  journey: ['#b45d20', <>
    <circle cx="15.5" cy="7" r="3.5" fill="#ffd380" />
    <path d="m2 15 5.5-7 5 6 4-3 5.5 5M2 19c5-2 8-2 11-1s6 1 9 0M8 21.5h8" />
  </>],
  bio: ['#81509a', <>
    <circle cx="12" cy="7.5" r="4.25" fill="currentColor" fillOpacity=".14" />
    <path d="M3.5 21c.4-4.3 3.6-7 8.5-7s8.1 2.7 8.5 7Z" fill="currentColor" fillOpacity=".14" />
  </>],
  quotes: ['#237b75', <path d="M10 5C4.5 5 2.5 10 2.5 14v3.5A1.5 1.5 0 0 0 4 19h4.5a1.5 1.5 0 0 0 1.5-1.5v-5H6.5C6.5 10.5 8 9 10 8Zm11.5 0C16 5 14 10 14 14v3.5a1.5 1.5 0 0 0 1.5 1.5H20a1.5 1.5 0 0 0 1.5-1.5v-5H18C18 10.5 19.5 9 21.5 8Z" fill="currentColor" fillOpacity=".18" />],
  contribution: ['#ad4950', <path d="M12 21 3.9 13A5.8 5.8 0 0 1 12 4.7 5.8 5.8 0 0 1 20.1 13Z" />],
  teachings: ['#a06511', <>
    <path d="M2.5 8Q8 7.5 12 11q4-3.5 9.5-3v10Q16 17.5 12 21q-4-3.5-9.5-3Z" fill="#ffe3a7" />
    <path d="M12 11v10m0-15.5v-3M8.5 6 7 4m8.5 2L17 4" />
  </>],
  yogam: ['#845294', <>
    <circle cx="12" cy="5" r="2.5" fill="currentColor" fillOpacity=".16" />
    <path d="M2 15c5 0 4-6 10-6s5 6 10 6M9 13l-1 3.5-4 1A1.8 1.8 0 0 0 4.5 21H9l6-2.5M15 13l1 3.5 4 1a1.8 1.8 0 0 1-.5 3.5H15l-6-2.5" />
  </>],
  registration: ['#3168a1', <>
    <rect x="3" y="5" width="18" height="16" rx="3" />
    <path d="M3 10h18M7.5 3v4m9-4v4M9 15.5l2 2 4-4" />
  </>],
  personal: ['#8c511f', <path d="M12 3 2 8l10 5 10-5-10-5ZM5 10v6q7 7 14 0v-6m3-2v9" />],
  recordings: ['#b44242', <>
    <rect x="2" y="4" width="20" height="14" rx="3" fill="currentColor" fillOpacity=".09" />
    <path d="m10 8 5 3-5 3Z" strokeWidth="1.2" fill="currentColor" />
    <path d="M7 21h10" />
  </>],
  appointment: ['#1b7877', <>
    <circle cx="12" cy="12" r="9.25" fill="currentColor" fillOpacity=".09" />
    <path d="M12 6.5V12l4 2.5" />
  </>],
  feedback: ['#b54c71', <>
    <path d="M6 3.5h12a3.5 3.5 0 0 1 3.5 3.5v8a3.5 3.5 0 0 1-3.5 3.5H10l-5 3V18a3.5 3.5 0 0 1-2.5-3V7A3.5 3.5 0 0 1 6 3.5Z" />
    <path d="M12 15 8.5 11.5A2.4 2.4 0 0 1 12 8.2a2.4 2.4 0 0 1 3.5 3.3Z" fill="currentColor" fillOpacity=".22" strokeWidth="1.4" />
  </>],
  deeksha: ['#b95e12', <>
    <path d="M12 2c.2 3-3 4-3 6.5a3 3 0 1 0 6 0C15 6 13 4 12 2Z" fill="#ffc75d" />
    <path d="M2.5 13.5h19C20.4 17.7 17 20 12 20s-8.4-2.3-9.5-6.5Z" fill="currentColor" fillOpacity=".16" />
    <path d="M8.5 21.5h7M4 7l2 2m14-2-2 2" />
  </>],
  book: ['#567645', <>
    <path d="M5 19V5.5A2.5 2.5 0 0 1 7.5 3H20v14H7.5a2 2 0 1 0 0 4H20m-1-4v4" />
    <path d="M10 3v8l2.5-2L15 11V3" fill="currentColor" fillOpacity=".18" />
  </>],
  gallery: ['#4366a0', <>
    <rect x="5.5" y="3" width="16" height="15" rx="2.5" />
    <path d="m6 15 4-4 3 3 4.5-5 4 4.5M2.5 7v11A3 3 0 0 0 5.5 21h12" />
    <circle cx="11" cy="7.5" r="1.3" stroke="none" fill="currentColor" />
  </>],
  photos: ['#4366a0', <>
    <path d="M5 7h2l2-3h6l2 3h2a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Z" />
    <circle cx="12" cy="13" r="3.75" />
  </>],
  videos: ['#4366a0', <>
    <rect x="2" y="6" width="13" height="12" rx="2.5" />
    <path d="m15 10 6.5-3.5v11L15 14Z" fill="currentColor" fillOpacity=".15" />
  </>],
  purpose: ['#a45d1c', <path d="M12 20c-5-4-5-11 0-17 5 6 5 13 0 17Zm0 0C6 20 2.5 16 2 9c3 .8 5 2.3 6.3 4.3M12 20c6 0 9.5-4 10-11-3 .8-5 2.3-6.3 4.3" />],
  login: [null, <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M3 12h12m-5-5 5 5-5 5" />],
  logout: [null, <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4m-1-8h12m-5-5 5 5-5 5" />],
  privacy: [null, <path d="m12 2 8 3v6q0 7-8 11-8-4-8-11V5Zm-3.5 9.5L11 14l4.5-5" />],
  terms: [null, <path d="M5 3h9l5 5v13H5Zm9 0v5h5M9 12h6m-6 4h6" />],
  refund: [null, <path d="M4 10a8.5 8.5 0 1 1 1.5 7M3 4v6h6m1-2h5m-5 3h5m-2-3c2 2 1 5-3 5l4 4" />],
  purchases: [null, <path d="M4 3h16v18l-4-2-4 2-4-2-4 2Zm4 5h8m-8 4h5" />],
}

export function MenuIcon({ name }) {
  const [color, drawing] = icons[name]
  return (
    <svg className="menu-icon" aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24"
      color={color} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {drawing}
    </svg>
  )
}
