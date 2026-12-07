export function SpinnerIcon({ size = 14 }) {
  return (
    <svg
      className="btn-spinner"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray="40 20"
      />
    </svg>
  );
}

export function BusyLabel({ busy, children }) {
  return (
    <span className={busy ? "btn-label is-busy" : "btn-label"}>
      {busy ? (
        <span className="btn-spinner-wrap" aria-hidden="true">
          <SpinnerIcon />
        </span>
      ) : null}
      <span className="btn-label-text">{children}</span>
    </span>
  );
}
