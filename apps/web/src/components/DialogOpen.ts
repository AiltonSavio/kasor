import { createContext } from "react";

/** Whether the dialog around a component is open: a closed dialog stays mounted, and must say nothing. */
export const DialogOpen = createContext(true);
