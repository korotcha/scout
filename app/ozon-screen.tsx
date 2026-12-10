"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { fmt, pct, prettyMonth } from "@/lib/market-types";
import { queryKey, type History } from "@/lib/ozon-history";
import { shiftMonth } from "@/lib/search-demand";
import { growth, ozonRows, ozonState, supplyKey, type OzonCatalog, type Competition, type Supply } from "@/lib/ozon-screener";
import type { QueryList } from "@/lib/query-status";
import type { ScreenerState } from "@/lib/screener";
import type { SubjectChange } from "./subject-settings";
import { ScreenerView } from "./screener-view";
import { OzonExplorer } from "./ozon-explorer";

export type SupplyState = { catalog: OzonCatalog; revision: string; reports: Competition[] };
export type Archive = { months: string[]; entries: History[] };
type Props = Archive & SupplyState & {
  onDatabase: () => void; saveSubjects: (changes: SubjectChange[]) => Promise<void>;
  loadPoint?: (query: string, month: string) => Promise<void>;
};

export function OzonScreen({ months, entries, catalog, reports, saveSubjects, loadPoint, onDatabase }: Props) {
  const [month, setMonth] = useState(() => {
    try { const saved = localStorage.getItem("scout-ozon-month"); if (saved && months.includes(saved)) return saved; } catch {}
    return months[months.length - 1];
  });
  const [basis, setBasis] = useState<Supply>("sku");
  const [list, setList] = useState<QueryList>("all");
  const [state, setState] = useState<ScreenerState>(ozonState);
  const [opened, setOpened] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const yearAgo = shiftMonth(month, -12);
  const lastMonth = shiftMonth(month, -1);
  const hasLastYear = months.includes(yearAgo);
  const rows = useMemo(() => ozonRows(entries, month, catalog, reports, basis), [entries, month, catalog, reports, basis]);
  const subjects = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [, name] of catalog.subjects) counts.set(name, 0);
    for (const row of rows) if (row.subject !== "—") counts.set(row.subject, (counts.get(row.subject) ?? 0) + 1);
    return [...counts].map(([subject, count]) => ({ subject, count, excluded: catalog.hidden.includes(subject) }));
  }, [rows, catalog]);
  const selected = useMemo(() => opened ? entries.find(entry => entry.key === queryKey(opened)) : undefined, [entries, opened]);
  const known = useMemo(() => new Map(reports.map(point => [supplyKey(point.month, point.query), point])), [reports]);
  const chosen = opened ? rows.find(row => row.query === opened) : undefined;
  const prior = useMemo(() => {
    if (!selected || !selected.byMonth.has(yearAgo)) return null;
    return ozonRows([selected], yearAgo, catalog, reports, basis)[0];
  }, [selected, yearAgo, catalog, reports, basis]);
  const paired = [month, yearAgo].filter(m => selected?.byMonth.has(m));
  const needed = paired.filter(m => !known.has(supplyKey(m, opened)));
  const initialPair = [hasLastYear ? yearAgo : months.includes(lastMonth) ? lastMonth : month, month];
  async function fetchPoints() {
    if (busy || !needed.length || !loadPoint) return;
    setBusy(true);
    setMessage("");
    try {
      for (const m of needed) await loadPoint(opened, m);
      toast.success("Сводки MPStats сохранены в базе Ozon.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Ошибка загрузки MPStats."); }
    finally { setBusy(false); }
  }
  function switchBasis(value: Supply) {
    setBasis(value);
    setState(s => ({ ...ozonState(), search: s.search }));
  }
  return <>
    <div className="context-bar oz-screen-context">
      <div className="context-selection">
        <label htmlFor="ozon-period">Месяц отчёта</label>
        <Select value={month} onValueChange={v => {
          setMonth(v); setList("all"); setState(s => ({ ...ozonState(), search: s.search }));
          try { localStorage.setItem("scout-ozon-month", v); } catch {}
        }}>
          <SelectTrigger className="context-month" id="ozon-period"><SelectValue /></SelectTrigger>
          <SelectContent>{[...months].reverse().map(m => <SelectItem key={m} value={m}>{prettyMonth(m)}</SelectItem>)}</SelectContent>
        </Select>
        <label htmlFor="ozon-source">Конкуренция</label>
        <Select value={basis} onValueChange={v => switchBasis(v as Supply)}>
          <SelectTrigger className="context-month" id="ozon-source"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="sku">Артикулы</SelectItem>
            <SelectItem value="results">Вся выдача</SelectItem>
            <SelectItem value="top">Топ-100</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <span className="context-source">Спрос из Ozon · {fmt(rows.length)} фраз · {basis === "sku" ? "с артикулами" : "с данными MPStats"} {fmt(rows.filter(row => row.articles != null).length)}</span>
    </div>
    <ScreenerView key={month + basis} rows={rows} periods={{ period: month, comparisonPeriod: yearAgo }}
      loading={false} error="" state={state} onChange={setState} list={list} onListChange={setList} candidates={[]}
      launchPeriod={month} onChanged={() => {}} canDecide={false} onSaved={() => {}} subjects={subjects}
      onSubjectsChanged={() => {}} onOpen={(_, query) => { setOpened(query); setMessage(""); }} onRetry={() => location.reload()}
      ozon={{ supply: basis, hasLastYear, saveSubjects, onDatabase }} />
    <Dialog open={!!opened} onOpenChange={v => { if (!v && !busy) setOpened(""); }}>
      <DialogContent className="ozon oz-report-dialog max-h-[92dvh] overflow-y-auto sm:max-w-[min(96vw,1120px)]" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>История запроса «{opened}»</DialogTitle>
          <DialogDescription>Ozon · спрос по месяцам и конкуренция в поиске</DialogDescription>
        </DialogHeader>
        {chosen && <div className="oz-table-wrap">
          <table>
            <caption>{basis === "sku" ? "По уникальным артикулам" : basis === "top" ? "По товарам, попадавшим в топ-100 за месяц" : "По числу результатов на конец месяца"}</caption>
            <thead><tr><th>Показатель</th><th>{prettyMonth(yearAgo)}</th><th>{prettyMonth(month)}</th><th>Рост г/г</th></tr></thead>
            <tbody>
              <tr><td>Спрос Ozon</td><td>{fmt(prior?.frequency)}</td><td>{fmt(chosen.frequency)}</td><td>{pct(chosen.yoyDemand)}</td></tr>
              <tr><td>{basis === "sku" ? "Артикулов" : basis === "top" ? "Товаров в топ-100" : "Результатов в выдаче"}</td>
                <td>{fmt(prior?.articles)}</td><td>{fmt(chosen.articles)}</td><td>{pct(growth(chosen.articles, prior?.articles ?? null))}</td></tr>
              <tr><td>Спрос на товар</td><td>{fmt(prior?.perArticle, 2)}</td><td>{fmt(chosen.perArticle, 2)}</td><td>{pct(chosen.yoyPressure)}</td></tr>
            </tbody>
          </table>
          <p className="oz-muted">{basis === "sku" && !chosen.articles ? "Число артикулов отсутствует. Его можно добавить в базе Ozon." : "Спрос на товар — это популярность запроса, делённая на число товаров в выбранной группе."}</p>
        </div>}
        <div className="oz-box oz-result mb-0">
          <div className="oz-row flex-wrap">
            <div>
              <h3>Выдача MPStats</h3>
              {paired.map(m => {
                const point = known.get(supplyKey(m, opened));
                return <p key={m}>{prettyMonth(m)} · {point
                  ? "вся выдача " + fmt(point.results) + " · товаров в топ-100 за месяц " + fmt(point.items) + " · продавцов " + fmt(point.sellers)
                  : "сводка не загружена"}</p>;
              })}
              <p className="oz-muted">Один товар учитывается в составе топ-100 за месяц, даже если он был там лишь часть периода.</p>
            </div>
            <div className="grid gap-1">
              {loadPoint && needed.length > 0 && <>
                <Button variant="outline" disabled={busy} onClick={() => void fetchPoints()}>{busy ? "Загружаем…" : "Загрузить из MPStats"}</Button>
                <span className="oz-muted">До {needed.length} {needed.length === 1 ? "отчёта" : "отчётов"} из лимита тарифа</span>
              </>}
              {paired.some(m => known.get(supplyKey(m, opened))?.items) && <Button variant="outline" disabled={busy}
                onClick={() => { switchBasis("top"); setOpened(""); setState({ ...ozonState(), search: opened }); }}>Сравнить по топ-100</Button>}
            </div>
          </div>
          {message && <p role="alert" className="oz-error">{message}</p>}
        </div>
        {selected && <OzonExplorer key={opened} entries={[selected]} months={months} initialPair={initialPair} initialQuery={opened} />}
      </DialogContent>
    </Dialog>
  </>;
}
