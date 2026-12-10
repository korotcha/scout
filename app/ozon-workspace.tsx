"use client";

import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { makeIndex, type Report, type ReportInfo } from "@/lib/ozon-history";
import { OzonExplorer, monthName, number } from "./ozon-explorer";
import { OzonScreen, type Archive, type SupplyState } from "./ozon-screen";
import { emptyCatalog, parseSupplyTable, type Competition } from "@/lib/ozon-screener";
import type { SubjectChange } from "./subject-settings";
import { Textarea } from "@/components/ui/textarea";
import { prettyMonth } from "@/lib/market-types";
import "./ozon.css";

async function json<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? "SCOUT не вернул данные. Повторите загрузку.");
  return data;
}

const endpoint = "/api/ozon/supply";
function submit<T>(data: unknown) {
  return json<T>(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
}

export default function OzonWorkspace({ database, onDatabase, onScreen }: {
  database: boolean; onDatabase: () => void; onScreen: () => void;
}) {
  const [supply, setSupply] = useState<SupplyState>({ catalog: emptyCatalog(), revision: "", reports: [] });
  const [table, setTable] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  async function editCatalog(data: { action: "hide"; changes: SubjectChange[] } | { action: "import"; text: string }) {
    const saved = await submit<Pick<SupplyState, "catalog" | "revision">>({ ...data, revision: supply.revision });
    setSupply(prev => ({ ...prev, ...saved }));
  }
  async function addTable() {
    setSaving(true); setIssue(""); setNotice("");
    try {
      const rows = parseSupplyTable(table);
      await editCatalog({ action: "import", text: table });
      setNotice("Строк проверено и сохранено — " + number(rows.length) + "."); setTable("");
    } catch (e) { setIssue(e instanceof Error ? e.message : "Не удалось сохранить."); }
    finally { setSaving(false); }
  }
  async function loadPoint(query: string, month: string) {
    const { point } = await submit<{ point: Competition }>({ action: "load", query, month });
    setSupply(prev => ({ ...prev, reports: [...prev.reports.filter(p => p.query !== point.query || p.month !== point.month), point] }));
  }
  const input = useRef<HTMLInputElement>(null);
  const [archive, setArchive] = useState<Archive>();
  const [progress, setProgress] = useState("Открываем архив…");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState("");
  const [results, setResults] = useState<{ name: string; text: string; failed?: boolean }[]>([]);
  const [revision, reload] = useState(0);
  const cache = useRef(new Map<string, Report>());

  useEffect(() => {
    const abort = new AbortController();
    const signal = abort.signal;
    async function load() {
      setError("");
      setProgress("Открываем архив…");
      const [{ months }, saved] = await Promise.all([json<{ months: ReportInfo[] }>("/api/ozon", { signal }), json<SupplyState>(endpoint, { signal })]);
      const reports: Report[] = [];
      let cursor = 0, done = 0;
      async function worker() {
        while (cursor < months.length && !signal.aborted) {
          const i = cursor++;
          const { month, etag, count } = months[i];
          const data = cache.current.get(etag) ?? await json<Report>("/api/ozon?month=" + month, { signal });
          if (data.month !== month || data.rows.length !== count) throw new Error("Архив изменился во время загрузки. Обновите данные.");
          cache.current.set(etag, data);
          reports[i] = data;
          if (!signal.aborted) setProgress("Загружено месяцев " + ++done + " из " + months.length);
        }
      }
      await Promise.all(Array.from({ length: Math.min(months.length, 4) }, worker));
      if (signal.aborted) return;
      setSupply(saved);
      setArchive({ months: months.map(r => r.month), entries: makeIndex(reports) });
      setProgress("");
    }
    load().catch(reason => {
      if (signal.aborted) return;
      abort.abort();
      setError(reason.message || "Архив недоступен.");
      setProgress("");
    });
    return () => abort.abort();
  }, [revision]);

  async function upload(files: File[]) {
    if (!files.length) return;
    setResults([]);
    let changed = false;
    for (const [i, file] of files.entries()) {
      setUploading("Импорт " + (i + 1) + " из " + files.length);
      const name = file.name;
      try {
        if (!/\.xlsx$/i.test(name) || file.size > 4 * 1024 * 1024) throw new Error("Нужен XLSX до 4 МБ.");
        const data = await json<{ month: string; added: number; skipped: number }>("/api/ozon?name=" + encodeURIComponent(name), {
          method: "POST", headers: { "x-scout-import": "ozon" }, body: file,
        });
        changed ||= data.added > 0;
        const text = monthName(data.month) + " · добавлено " + number(data.added) + " · уже в архиве " + number(data.skipped);
        setResults(list => [...list, { name, text }]);
      } catch (reason) {
        setResults(list => [...list, { name, failed: true, text: reason instanceof Error ? reason.message : "Ошибка импорта." }]);
      }
    }
    setUploading("");
    if (changed) reload(n => n + 1);
  }

  const months = archive?.months ?? [];
  if (!database) {
    if (error) return <div className="workspace-page" role="alert">{error} <Button onClick={() => reload(n => n + 1)}>Повторить</Button></div>;
    if (progress || !archive || uploading) return <p className="workspace-page" role="status">{uploading || progress}</p>;
    if (!months.length) return <div className="workspace-page"><Button onClick={onDatabase}>Добавить отчёты Ozon</Button></div>;
    return <OzonScreen {...archive} {...supply} loadPoint={loadPoint} onDatabase={onDatabase}
      saveSubjects={changes => editCatalog({ action: "hide", changes })} />;
  }
  return <main className="workspace-page ozon">
    <div className="oz-row oz-heading">
      <div>
        <h1>Базы данных Ozon</h1>
        <p>{archive && months.length > 0
          ? [monthName(months[0]) + " — " + monthName(months[months.length - 1]), "месяцев в архиве " + months.length, number(archive.entries.length) + " разных фраз"].join(" · ")
          : "Архив ежемесячных отчётов Ozon Seller"}</p>
      </div>
      <div className="oz-import">
        <Button variant="outline" disabled={!!uploading || !!progress} onClick={() => input.current?.click()}>
          <Upload size={16} />{uploading || "Добавить отчёты"}
        </Button>
        <input hidden ref={input} type="file" accept=".xlsx" multiple aria-label="Файлы Ozon"
          onChange={e => { void upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        <span>«Все показатели» · XLSX за полный месяц</span>
      </div>
    </div>
    <div className="oz-box oz-result">
      <div className="oz-row flex-wrap"><h3>Месячные отчёты Ozon</h3><Button onClick={onScreen}>Открыть скринер Ozon</Button></div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">{months.map(month =>
        <div key={month}><strong>{prettyMonth(month)}</strong><p className="oz-muted">{number(archive!.entries.filter(item => item.byMonth.has(month)).length)} фраз</p></div>)}</div>
    </div>
    <details className="oz-box oz-result">
      <summary className="cursor-pointer font-semibold">Артикулы и предметы Ozon · значений по месяцам {number(supply.catalog.counts.length)} · фраз с предметом {number(supply.catalog.subjects.length)}</summary>
      <p className="my-3">Вставьте из Excel четыре столбца в указанном порядке. Для месяца используйте формат ГГГГ-ММ. Если известен только предмет, оставьте третий столбец пустым. Предмет применяется ко всем месяцам фразы.</p>
      <p className="mb-2">Берите число уникальных артикулов по точному запросу на конец месяца. Среднее число просмотренных товаров и состав топ-100 для этой колонки не подходят.</p>
      <Textarea value={table} onChange={e => setTable(e.target.value)} aria-label="Данные об артикулах и предметах" placeholder={"Месяц\tЗапрос\tАртикулов\tПредмет Ozon"} />
      <Button disabled={!!error || !!progress || saving || !table.trim()} className="mt-3" onClick={() => void addTable()}>Проверить и сохранить</Button>
      {issue && <p role="alert" className="oz-error">{issue}</p>}
      {notice && <p role="status">{notice}</p>}
    </details>
    <details className="oz-box oz-result">
      <summary className="cursor-pointer font-semibold">Сохранённые сводки MPStats · {number(supply.reports.length)}</summary>
      <p className="oz-muted">Откройте запрос в скринере, чтобы загрузить сводку за выбранный месяц и тот же месяц год назад. Просмотр сохранённых данных не расходует лимит.</p>
      <div className="oz-table-wrap"><table><thead><tr><th>Запрос</th><th>Месяц</th><th>Вся выдача</th><th>Товаров в топ-100 за месяц</th><th>Продавцов</th></tr></thead>
        <tbody>{supply.reports.map(p => <tr key={p.month + p.query}><td>{p.query}</td><td>{prettyMonth(p.month)}</td><td>{p.results ?? "—"}</td><td>{p.items ?? "—"}</td><td>{p.sellers ?? "—"}</td></tr>)}</tbody></table></div>
    </details>
    {results.length > 0 && <div className="oz-box oz-result" aria-live="polite">
      {!uploading && <button className="oz-link float-right" onClick={() => setResults([])}>Закрыть</button>}
      {results.map(({ name, text, failed }, i) => <p key={i} className={failed ? "oz-error" : ""}>{name} · {text}</p>)}
    </div>}
    {progress && <p role="status" className="oz-box oz-result">{progress}</p>}
    {error && <div role="alert" className="oz-box oz-result oz-error">{error} <button className="oz-link" onClick={() => reload(n => n + 1)}>Обновить данные</button></div>}
    {archive && !error && (months.length ? <OzonExplorer {...archive} key={months.join()} /> :
      <p className="oz-box oz-result">Добавьте один или несколько отчётов из «Аналитика → Поисковые запросы». Период определяется по датам внутри каждого файла.</p>)}
  </main>;
}
