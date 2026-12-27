type Replacement = { id: string; name: string; lb: number | null; reason: string; shared: number; borrowed: boolean };
export type CardDetails = {
  rarity: string;
  stats: { name: string; values: Record<string, number> }[];
  unique: string[];
  alternatives: Replacement[];
};
