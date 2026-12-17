export const ENTRANCES = ["share", "telegram", "discord"] as const;
export type Entrance = (typeof ENTRANCES)[number];

export function parseEntrance(value: unknown): Entrance | undefined {
  return ENTRANCES.find((entrance) => entrance === value);
}
