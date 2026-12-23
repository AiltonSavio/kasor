import type { ReactNode } from "react";
import { Button } from "./Button";
import "./yoursBanner.css";

/** One unfinished Purchase or game: what it waits for, and Continue where it can be taken up again. */
export function YoursBanner({
  children,
  href,
  action = "Continue",
}: {
  children: ReactNode;
  href?: string;
  action?: string;
}) {
  return (
    <div className="yours-banner">
      <p className="yours-banner-words">{children}</p>
      {href ? (
        <Button variant="primary" size="small" href={href}>
          {action}
        </Button>
      ) : null}
    </div>
  );
}
