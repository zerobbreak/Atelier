/** "pro" -> "Pro", "max_5x" -> "Max 5x". Returns null when there is nothing to show. */
export function formatPlan(plan: string | null | undefined): string | null {
  if (!plan) return null;
  const words = plan
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  return words.length > 0 ? words.join(" ") : null;
}
