"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { calendar, change, comparisonMonths, metrics, queryKey, valueAt, type History } from "@/lib/ozon-history";

const names = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const short = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
export function monthName(m: string) { return names[Number(m.slice(5)) - 1] + " " + m.slice(0, 4); }
const label = (m: string) => short[Number(m.slice(5)) - 1] + " " + m.slice(2, 4);
const formatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("ru-RU", { notation: "compact", maximumFractionDigits: 1 });
export const number = (v: number) => formatter.format(v);
const colors = ["#1d60c3", "#008370", "#bb620c", "#7747bb", "#bb3660"];
const pageSize = 12;
function show(v: number | null, i: number, axis = false) {
  if (v == null) return "—";
  const unit = metrics[i].unit;
  if (unit === "percent") return number(v * 100) + "%";
  return (axis ? compact.format(v) : number(v)) + (unit === "money" && !axis ? " ₽" : "");
}
function Delta({ value, metric }: { value: number | null; metric: number }) {
  if (value == null) return <span>—</span>;
  return <span className={value > 0 ? "oz-up" : value < 0 ? "oz-down" : ""}>
    {value > 0 ? "+" : ""}{number(value)}{metrics[metric].unit === "percent" ? " п. п." : "%"}
  </span>;
}

type Mode = "all" | "years" | "spring";
function Chart({ item, monthRange, years, mode, metric }: {
  item: History; monthRange: string[]; years: string[]; mode: Mode; metric: number;
}) {
  const overlay = mode !== "all";
  const series = overlay ? years : ["Значение"];
  const labels = mode === "spring" ? short.slice(2, 5) : short;
  const data = overlay ? labels.map(tick => ({
    tick,
    ...Object.fromEntries(years.map(y => [y, valueAt(item, y + "-" + String(short.indexOf(tick) + 1).padStart(2, "0"), metric)])),
  })) : monthRange.map(m => ({ tick: label(m), Значение: valueAt(item, m, metric) }));
  return <>
    {overlay && <div className="oz-legend">{years.map((y, i) => <span key={y} style={{ color: colors[i % colors.length] }}>● {y}</span>)}</div>}
    <div className="oz-chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={data} margin={{ top: 10, right: 18, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#e5e7eb" vertical={false} />
          <XAxis dataKey="tick" tickLine={false} axisLine={false} tickMargin={10} tick={{ fontSize: 11 }} minTickGap={9} padding={{ left: 12, right: 12 }} />
          <YAxis tickFormatter={v => show(Number(v), metric, true)} tickLine={false} axisLine={false} width={72} tick={{ fontSize: 11 }} />
          <Tooltip isAnimationActive={false} contentStyle={{ borderRadius: 5, fontSize: 13, borderColor: "#d1d5db" }}
            formatter={(v, name) => [show(Number(v), metric), overlay ? name : metrics[metric].title]} />
          {series.map((key, i) => <Line key={key} dataKey={key} name={key} type="linear"
            stroke={colors[i % colors.length]} strokeWidth={2.5} dot={{ r: 3, strokeWidth: 2, fill: "#fff" }}
            activeDot={{ r: 5 }} connectNulls={false} isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  </>;
}

function Detail({ item, metric, setMetric, months, base, current, mode, years }: {
  item: History; metric: number; setMetric: (i: number) => void; months: string[];
  base: string; current: string; mode: Mode; years: string[];
}) {
  const before = valueAt(item, base, metric);
  const after = valueAt(item, current, metric);
  const full = calendar(months[0], months[months.length - 1]);
  const range = mode === "spring" ? years.flatMap(y => calendar(y + "-03", y + "-05")) : full;
  const observed = range.filter(month => valueAt(item, month, metric) != null);
  const peak = observed.reduce((best, month) =>
    (valueAt(item, month, metric) ?? -Infinity) > (valueAt(item, best, metric) ?? -Infinity) ? month : best, observed[0]);
  const both = base !== current && before != null && after != null;
  const active = metrics[metric];
  return <section className="oz-detail oz-box" aria-label="История запроса">
    <div className="oz-row oz-query">
      <h2>{item.query}</h2>
      <span>Месяцев со значением {observed.length} из {range.length}</span>
    </div>
    <div className="oz-cards">
      <div><span>{monthName(base)}</span><strong>{show(before, metric)}</strong></div>
      <div><span>{monthName(current)}</span><strong>{show(after, metric)}</strong></div>
      <div><span>Изменение</span><strong><Delta value={both ? change(before, after, metric) : null} metric={metric} /></strong></div>
      <div><span>Пик{peak ? " · " + label(peak) : ""}</span><strong>{peak ? show(valueAt(item, peak, metric), metric) : "—"}</strong></div>
    </div>
    <div className="oz-graph">
      <h3>{active.title}</h3>
      <p className="oz-muted">{active.hint}</p>
      {observed.length ? <Chart {...{ item, metric, years, mode, monthRange: range }} /> :
        <p className="oz-no-data">Для этой фразы нет значений за выбранный период.</p>}
      <p className="oz-muted">Пропуск означает, что в отчёте нет значения или сам отчёт отсутствует. Нулевой спрос из этого не следует.</p>
    </div>
    <div className="oz-table-wrap">
      <table>
        <caption>Значения по месяцам</caption>
        <thead><tr><th>Месяц</th><th>{active.title}</th><th>К прошлому месяцу</th><th>Год к году</th></tr></thead>
        <tbody>{range.map(m => {
          const value = valueAt(item, m, metric);
          const index = full.indexOf(m);
          const lastYear = String(Number(m.slice(0, 4)) - 1) + m.slice(4);
          const missing = !months.includes(m) ? "Нет отчёта" : !item.byMonth.has(m) ? "Нет в выгрузке" : "—";
          return <tr key={m} className={m === base || m === current ? "oz-highlight" : ""}>
            <td>{monthName(m)}</td>
            <td>{value == null ? missing : show(value, metric)}</td>
            <td><Delta value={index > 0 ? change(valueAt(item, full[index - 1], metric), value, metric) : null} metric={metric} /></td>
            <td><Delta value={change(valueAt(item, lastYear, metric), value, metric)} metric={metric} /></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="oz-other">
      <h3>Все показатели</h3>
      <p className="oz-muted">{monthName(base)} → {monthName(current)}. Выберите показатель, чтобы открыть график.</p>
      <div>{metrics.map(({ title }, i) => <button key={title} aria-pressed={metric === i} onClick={() => {
        setMetric(i);
        document.querySelector(".oz-detail")?.scrollIntoView({ block: "start" });
      }}>
        <span>{title}</span>
        <strong>{show(valueAt(item, base, i), i)} → {show(valueAt(item, current, i), i)}</strong>
      </button>)}</div>
    </div>
  </section>;
}

export function OzonExplorer({ months, entries, initialQuery = "", initialPair }: { months: string[]; entries: History[]; initialQuery?: string; initialPair?: string[] }) {
  const [[base, current], setPair] = useState(() => initialPair ?? comparisonMonths(months));
  const [mode, setMode] = useState<Mode>("all");
  const [metric, setMetric] = useState(0);
  const [search, setSearch] = useState(initialQuery);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("current");
  const [page, setPage] = useState(0);
  const [selected, select] = useState("");
  const needle = useDeferredValue(queryKey(search));
  const years = [...new Set(months.map(m => m.slice(0, 4)))];
  const spring = months.filter(m => /-0[345]$/.test(m));
  const springYears = [...new Set(spring.map(m => m.slice(0, 4)))];
  const same = base === current;
  const comparison = useMemo(() => {
    const result = entries.filter(item => entries.length === 1 || mode !== "spring" || [...item.byMonth.keys()].some(m => /-0[345]$/.test(m)))
      .map(item => {
        const a = valueAt(item, base, metric);
        const b = valueAt(item, current, metric);
        return { item, a, b, delta: same ? null : change(a, b, metric) };
      });
    return { result, common: result.filter(row => row.a != null && row.b != null).length };
  }, [base, current, entries, metric, mode, same]);
  const filtered = useMemo(() => {
    const rows = comparison.result.filter(({ item, a, b, delta }) => item.key.includes(needle) &&
      (filter === "all" || (filter === "common" && a != null && b != null) ||
       (filter === "up" && delta != null && delta > 0) || (filter === "down" && delta != null && delta < 0)));
    const score = (row: typeof rows[number]) => (sort === "current" ? row.b : sort === "base" ? row.a :
      sort === "fall" ? (row.delta == null ? null : -row.delta) : row.delta) ?? -Infinity;
    return rows.sort((x, y) => Number(y.item.key === needle) - Number(x.item.key === needle) ||
      score(y) - score(x) || (y.a ?? -Infinity) - (x.a ?? -Infinity) || x.item.key.localeCompare(y.item.key, "ru"));
  }, [comparison, filter, needle, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const shown = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const active = filtered.find(row => row.item.key === selected)?.item ?? shown[0]?.item;
  function reset() { setPage(0); select(""); }
  function keepQuery() { setPage(0); select(active?.key ?? ""); }
  function setModeAndDates(next: Mode) {
    setMode(next);
    keepQuery();
    setFilter("all");
    if (next === "spring") {
      const latest = spring.filter(m => m.startsWith(springYears.at(-1)!));
      setPair([latest[0], latest[latest.length - 1]]);
    } else if (mode === "spring") setPair(comparisonMonths(months));
  }
  const options = mode === "spring" ? spring : months;
  const detailOnly = !!initialQuery && entries.length === 1;
  return <>
    <div className="oz-box oz-controls">
      <label>Показатель
        <select value={metric} onChange={e => { keepQuery(); setMetric(Number(e.target.value)); setFilter("all"); }}>
          {metrics.map((m, i) => <option key={i} value={i}>{m.title}</option>)}
        </select>
      </label>
      <label>Базовый месяц
        <select value={base} onChange={e => { keepQuery(); setPair([e.target.value, current]); }}>
          {options.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </label>
      <label>Сравнить с
        <select value={current} onChange={e => { keepQuery(); setPair([base, e.target.value]); }}>
          {options.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </label>
      <div className="oz-mode" role="group" aria-label="Вид графика">
        {(["all", "years", "spring"] as const).map((value, i) =>
          <button key={value} aria-pressed={mode === value} disabled={value === "spring" && !spring.length}
            onClick={() => setModeAndDates(value)}>{["Вся история", "По годам", "Весна"][i]}</button>)}
      </div>
    </div>
    {!detailOnly && <p className="oz-summary">{same ? "Выберите два разных месяца для сравнения." :
      "В обоих месяцах есть значения для " + number(comparison.common) + " фраз."}
      {mode === "spring" && " За март, апрель и май в архиве " + number(comparison.result.length) + " фраз. Доступные годы — " + springYears.join(", ") + "."}
      {metric === 1 || metric === 2 ? " Показатели за 7 и 28 дней зависят от даты выгрузки." : ""}
    </p>}
    <div className={detailOnly ? "min-w-0" : "oz-grid"}>
      {!detailOnly && <aside className="oz-rail oz-box">
        <div className="oz-find">
          <div><Search size={16} aria-hidden /><input type="search" aria-label="Найти запрос" placeholder="Найти запрос" value={search}
            onChange={e => { setSearch(e.target.value); reset(); }} /></div>
          <div className="oz-filters">
            <select aria-label="Отбор запросов" value={filter} onChange={e => { setFilter(e.target.value); reset(); }}>
              <option value="all">Все фразы</option><option value="common">В обоих месяцах</option>
              <option value="up">Рост</option><option value="down">Снижение</option>
            </select>
            <select aria-label="Сортировка запросов" value={sort} onChange={e => { setSort(e.target.value); reset(); }}>
              <option value="current">По {label(current)}</option><option value="base">По {label(base)}</option>
              <option value="growth">По росту</option><option value="fall">По снижению</option>
            </select>
          </div>
        </div>
        <div className="oz-list-head"><span>Фразы · {number(filtered.length)}</span><span>{label(base)}</span><span>{label(current)}</span><span>Δ</span></div>
        <div className="oz-list">{shown.map(({ item, a, b, delta }) => <button key={item.key}
          aria-pressed={active?.key === item.key} onClick={() => {
            select(item.key);
            if (window.innerWidth < 950) requestAnimationFrame(() => document.querySelector(".oz-detail")?.scrollIntoView());
          }}>
          <strong>{item.query}</strong>
          <span>{show(a, metric)}</span><span>{show(b, metric)}</span><Delta value={delta} metric={metric} />
        </button>)}</div>
        {!shown.length && <p className="oz-result">Фразы не найдены. Измените поиск или отбор.</p>}
        <div className="oz-row oz-pages">
          <button aria-label="Предыдущая страница" disabled={!page} onClick={() => { setPage(page - 1); select(""); }}><ChevronLeft size={17}/></button>
          <span>{page + 1} из {number(pages)}</span>
          <button aria-label="Следующая страница" disabled={page + 1 >= pages} onClick={() => { setPage(page + 1); select(""); }}><ChevronRight size={17}/></button>
        </div>
      </aside>}
      {active ? <Detail {...{ item: active, metric, months, base, current, mode, years: mode === "spring" ? springYears : years }}
        setMetric={i => { setMetric(i); setPage(0); select(active.key); setFilter("all"); }} /> :
        <div className="oz-box oz-no-data">Выберите запрос для просмотра графика.</div>}
    </div>
  </>;
}
