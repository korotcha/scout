export const metrics = [
  { title: "Популярность запроса", unit: "count", hint: "Сколько покупателей искали товар по этой фразе." },
  { title: "Динамика за 28 дней", unit: "percent", hint: "Значение из файла Ozon зависит от даты выгрузки. Для сравнения месяцев используйте популярность." },
  { title: "Динамика за 7 дней", unit: "percent", hint: "Значение из файла Ozon зависит от даты выгрузки. Для сравнения месяцев используйте популярность." },
  { title: "Добавлений в корзину", unit: "count", hint: "Покупатели, добавившие хотя бы один товар из выдачи в корзину." },
  { title: "Конверсия в корзину", unit: "percent", hint: "Доля покупателей, добавивших товар в корзину, по данным Ozon." },
  { title: "Уникальные покупатели с заказами", unit: "count", hint: "Покупатели, которые заказали товар после перехода из поиска." },
  { title: "Конверсия в заказ", unit: "percent", hint: "Доля покупателей, оформивших заказ, по данным Ozon." },
  { title: "Заказано на сумму по запросам, ₽", unit: "money", hint: "Стоимость заказанных товаров по цене продажи." },
  { title: "Средняя цена", unit: "money", hint: "Средняя цена товаров, добавленных в корзину после поиска." },
  { title: "Показано товаров", unit: "mean", hint: "Сколько товаров в среднем посмотрели по запросу." },
  { title: "Конкуренты", unit: "mean", hint: "У скольких продавцов в среднем посмотрели товары." },
  { title: "Запросы без действий", unit: "count", hint: "Поиски без перехода к товару из выдачи." },
  { title: "Доля запросов без действий", unit: "percent", hint: "Доля поисков без перехода к товару из выдачи." },
  { title: "Запросы с похожими результатами", unit: "count", hint: "Поиски, для которых нашлись только похожие товары." },
  { title: "Доля запросов с похожими результатами", unit: "percent", hint: "Доля поисков, для которых нашлись только похожие товары." },
  { title: "Запросы без результатов", unit: "count", hint: "Поиски, для которых не нашлось подходящих товаров." },
  { title: "Доля запросов без результатов", unit: "percent", hint: "Доля поисков, для которых не нашлось подходящих товаров." },
] as const;

export type ReportRow = [string, ...(number | null)[]];
export type Report = { month: string; rows: ReportRow[] };
export type ReportInfo = { month: string; count: number; etag: string };
export type History = { query: string; key: string; byMonth: Map<string, ReportRow> };
export const queryKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export function makeIndex(reports: Report[]) {
  const index = new Map<string, History>();
  for (const { month, rows } of reports) {
    for (const row of rows) {
      const key = queryKey(row[0]);
      let entry = index.get(key);
      if (!entry) {
        entry = { key, query: row[0], byMonth: new Map() };
        index.set(key, entry);
      }
      entry.byMonth.set(month, row);
    }
  }
  return [...index.values()];
}

export function calendar(first: string, last: string) {
  const months = [];
  const date = new Date(first + "-01T00:00:00Z");
  while (date.toISOString().slice(0, 7) <= last) {
    months.push(date.toISOString().slice(0, 7));
    date.setUTCMonth(date.getUTCMonth() + 1);
  }
  return months;
}

export function valueAt(item: History, month: string, metric = 0) {
  const value = item.byMonth.get(month)?.[metric + 1];
  return typeof value === "number" ? value : null;
}

// Rates are compared in percentage points. A missing row is not zero demand.
export function change(before: number | null, after: number | null, metric = 0) {
  if (before == null || after == null) return null;
  if (metrics[metric].unit === "percent") return (after - before) * 100;
  return before > 0 ? (after - before) / before * 100 : null;
}

export function comparisonMonths(months: string[]) {
  const current = months[months.length - 1];
  const lastYear = (Number(current.slice(0, 4)) - 1) + current.slice(4);
  return [months.includes(lastYear) ? lastYear : months.at(-2) ?? current, current];
}
