/** A pending label ("Repaying", "Selling your Card"): the words, then three dots that pulse in turn, so the button keeps its size. */
export function Pending({ children }: { children: string }) {
  return (
    <>
      {children}
      <span className="pending-dots" aria-hidden="true">
        <span className="pending-dot" />
        <span className="pending-dot" style={{ animationDelay: "160ms" }} />
        <span className="pending-dot" style={{ animationDelay: "320ms" }} />
      </span>
    </>
  );
}

/** A brass check that draws itself: the mark of a thing that went through. */
export function Check() {
  return (
    <svg className="check-mark" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none">
      <path
        d="M3 8.5l3.2 3.2L13 4.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength="1"
      />
    </svg>
  );
}
