"use client";

import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { makeIndex, type History, type Report, type ReportInfo } from "@/lib/ozon-history";
import { OzonExplorer, monthName, number } from "./ozon-explorer";
import "./ozon.css";

async function json<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? "SCOUT не вернул данные. Повторите загрузку.");
  return data;
}

type Archive = { months: string[]; entries: History[] };

export default function OzonWorkspace() {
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
      const { months } = await json<{ months: ReportInfo[] }>("/api/ozon", { signal });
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
  return <main className="workspace-page ozon">
    <div className="oz-row oz-heading">
      <div>
        <h1>Поисковые запросы Ozon</h1>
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
