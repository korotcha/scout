import { queryKey, valueAt, type History } from "./ozon-history";
import { shiftMonth } from "./search-demand";
import { clearNumericFilters, defaultFilters, initialScreenerState } from "./screener";
import type { SummaryRow } from "./market-types";

export type Competition = { query: string; month: string; results: number | null; items: number | null; sellers: number | null };
export type OzonCatalog = {
  // Arrays are serialized as entries. A search phrase can be any text, including "__proto__".
  subjects: [string, string][];
  hidden: string[];
  counts: [string, string, number][];
};
export type Supply = "sku" | "results" | "top";
export const emptyCatalog = (): OzonCatalog => ({ subjects: [], hidden: [], counts: [] });
export const supplyKey = (month: string, query: string) => JSON.stringify([month, queryKey(query)]);
export const ratio = (a: number | null, b: number | null) =>
  a != null && b != null && b > 0 ? a / b : null;
export function growth(now: number | null, prior: number | null) {
  const value = ratio(now, prior);
  return value == null ? null : value - 1;
}

export function competitionPoint(query: string, month: string, raw: unknown): Competition {
  const row = raw as Record<string, unknown> | null;
  if (!row || typeof row.word !== "string" || queryKey(row.word) !== queryKey(query)) {
    throw Error("MPStats вернул другую фразу. Данные не сохранены.");
  }
  const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
  if (!["results", "items", "sellers"].some(k => typeof row[k] === "number")) throw Error("Неизвестный формат сводки MPStats.");
  return { query: queryKey(query), month, results: count(row.results), items: count(row.items), sellers: count(row.sellers) };
}

export function ozonRows(entries: History[], month: string, catalog: OzonCatalog, reports: Competition[], supply: Supply): SummaryRow[] {
  const previousYear = shiftMonth(month, -12), previousMonth = shiftMonth(month, -1);
  const subjects = new Map(catalog.subjects);
  const counts = new Map<string, number | null>();
  if (supply === "sku") {
    for (const [date, query, count] of catalog.counts) counts.set(supplyKey(date, query), count);
  } else {
    for (const report of reports) counts.set(supplyKey(report.month, report.query), supply === "top" ? report.items : report.results);
  }
  return entries.filter(item => item.byMonth.has(month)).map(item => {
    const frequency = valueAt(item, month);
    const prior = valueAt(item, previousYear);
    const articles = counts.get(supplyKey(month, item.key)) ?? null;
    const perArticle = ratio(frequency, articles);
    const priorPer = ratio(prior, counts.get(supplyKey(previousYear, item.key)) ?? null);
    return {
      query: item.query, subject: subjects.get(item.key) ?? "—", frequency,
      yoyDemand: growth(frequency, prior), articles, perArticle,
      yoyPressure: growth(perArticle, priorPer), mom: growth(frequency, valueAt(item, previousMonth)),
    };
  });
}

export function ozonState() {
  const state = initialScreenerState();
  return { ...state, filters: clearNumericFilters(state.filters) };
}

export function availableFilters(rows: SummaryRow[]) {
  const filters = defaultFilters();
  for (const key of ["yoyDemand", "perArticle", "yoyPressure"] as const) {
    filters[key].enabled = rows.some(row => row[key] != null);
  }
  return filters;
}

export function supplyLabel(supply: Supply) {
  return supply === "sku" ? "Артикулов" : supply === "top" ? "В топ-100" : "В выдаче";
}

export function parseSupplyTable(text: string) {
  const lines = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const output: { month: string; query: string; count?: number; subject?: string }[] = [];
  const seen = new Set<string>();
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const parts = line.split("\t").map(s => s.trim());
    const [month, query, raw, subject] = parts;
    if (i === 0 && /^месяц$/i.test(month) && /^запрос$/i.test(query)) continue;
    const count = raw ? Number(raw.replace(/[\s\u00a0]/g, "")) : undefined;
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !query || query.length > 500 || parts.length > 4 ||
        (count != null && (!/^[\d\s]+$/.test(raw) || !Number.isSafeInteger(count) || count < 1)) ||
        (!count && !subject) || (subject && (subject.length > 250 || subject === "—"))) {
      throw Error("Проверьте строку " + (i + 1) + ". Вставьте столбцы из таблицы с разделением табуляцией.");
    }
    const key = supplyKey(month, query);
    if (seen.has(key)) throw Error("Повтор запроса за один месяц в строке " + (i + 1) + ".");
    seen.add(key);
    output.push({ month, query, count, subject: subject || undefined });
  }
  if (!output.length || output.length > 25000) throw Error("Вставьте от 1 до 25 000 строк.");
  return output;
}
