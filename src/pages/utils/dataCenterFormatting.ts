export function formatStockPrice(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value !== "number" && typeof value !== "string") return "-";

  const numericValue = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isFinite(numericValue)) return String(value);
  return numericValue.toFixed(2);
}
