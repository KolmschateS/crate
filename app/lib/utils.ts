export { cn } from "cn"

export const safeUrl = (u: unknown): u is string => typeof u === "string" && /^https:\/\//i.test(u);

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
