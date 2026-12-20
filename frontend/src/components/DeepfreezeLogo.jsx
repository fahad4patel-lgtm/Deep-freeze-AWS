export function DeepfreezeLogo({ size = 26 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="df-logo-svg"
    >
      <path
        d="M32 7L53 19.2V44.8L32 57L11 44.8V19.2L32 7Z"
        fill="rgba(110, 168, 254, 0.12)"
        stroke="var(--accent)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M32 14.5L46 22.6V41.4L32 49.5L18 41.4V22.6L32 14.5Z"
        stroke="var(--accent-fg)"
        strokeOpacity="0.4"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M32 10.5V18.5M32 45.5V53.5"
        stroke="var(--text-main)"
        strokeOpacity="0.7"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M14.5 34H22.5L26.8 22L33.8 41.5L38.2 30H49.5"
        stroke="var(--text-main)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="26.8" cy="22" r="3.4" fill="var(--accent)" />
      <circle cx="49.5" cy="30" r="3" fill="var(--green)" />
    </svg>
  );
}
