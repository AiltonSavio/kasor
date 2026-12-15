import type { ReactNode } from "react";
import { Button } from "./Button";

/** One unfinished Purchase on Your Cards: what it waits for, and Continue where it can be taken up again. */
export function YoursBanner({ children, href }: { children: ReactNode; href?: string }) {
  return (
    <div className="yours-banner">
      <p>{children}</p>
      {href ? (
        <Button variant="primary" size="small" href={href}>
          Continue
        </Button>
      ) : null}
    </div>
  );
}
