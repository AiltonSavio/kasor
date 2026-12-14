/** The box every Pack face is drawn in, and one line of its lettering. */
export const PACK_W = 600;
export const PACK_H = 1000;

export type PackLine = {
  text: string;
  y: number;
  size: number;
  font: "serif" | "sans";
  weight: number;
  tracking: number;
  opacity: number;
};
