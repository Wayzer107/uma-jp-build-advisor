export type Model = { simple: boolean; mean: number[]; weights: Record<string, number[]> };
export type Example = { ids: number[]; lbs: number[]; types: string[]; policy: string };
export function predict(model: Model, row: Example): number[];
export function basis(row: Example, simple?: boolean): string[];
