/** The band's half height for a coil of this radius (slab widths), so the lettering is never stretched. */
export const halfBandUnits = (radius: number, aspect: number): number => (Math.PI * radius) / aspect;
