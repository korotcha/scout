import { Unzip, UnzipInflate } from "fflate";
import { SaxesParser } from "saxes";
import { metrics, queryKey, type Report, type ReportRow } from "./ozon-history";

export class ReportError extends Error {}
export const maxFileBytes = 4 * 1024 * 1024;

function xmlParts(input: Uint8Array) {
  const parts = new Map<string, Buffer[]>();
  let total = 0;
  const zip = new Unzip(entry => {
    if (!["xl/sharedStrings.xml", "xl/worksheets/sheet1.xml", "xl/workbook.xml"].includes(entry.name)) return;
    if (parts.has(entry.name)) throw new ReportError("Повторяющиеся разделы XLSX.");
    const chunks: Buffer[] = [];
    parts.set(entry.name, chunks);
    entry.ondata = (error, data) => {
      if (error) throw error;
      total += data.length;
      if (total > 32 * 1024 * 1024) throw new ReportError("Слишком большой объём данных в XLSX.");
      chunks.push(Buffer.from(data));
    };
    entry.start();
  });
  zip.register(UnzipInflate);
  for (let i = 0; i < input.length; i += 8192) {
    zip.push(input.subarray(i, i + 8192), i + 8192 >= input.length);
  }
  return (name: string) => Buffer.concat(parts.get("xl/" + name + ".xml") ?? []).toString("utf8");
}

function parser() {
  const xml = new SaxesParser();
  xml.on("doctype", () => { throw new ReportError("Недопустимый формат XML."); });
  return xml;
}

function period(text: string) {
  const match = /^Период:\s*01\.(\d\d)\.(20\d\d)\s*[-–—]\s*(\d\d)\.\1\.\2$/.exec(text.trim());
  if (!match || +match[1] < 1 || +match[1] > 12 ||
      new Date(Date.UTC(+match[2], +match[1], 0)).getUTCDate() !== +match[3]) {
    throw new ReportError("В ячейке A1 нужен период за полный календарный месяц.");
  }
  return match[2] + "-" + match[1];
}

function read(input: Uint8Array): Report {
  const part = xmlParts(input);
  const book = parser();
  const sheets: string[] = [];
  book.on("opentag", t => { if (t.name === "sheet") sheets.push(t.attributes.name); });
  book.write(part("workbook")).close();
  if (sheets.length !== 1 || sheets[0] !== "Все показатели") {
    throw new ReportError("Выберите выгрузку Ozon «Поисковые запросы» с листом «Все показатели».");
  }
  const strings: string[] = [];
  const shared = part("sharedStrings");
  if (shared) {
    let inText = false;
    let label = "";
    const xml = parser();
    xml.on("opentag", t => {
      if (t.name === "si") label = "";
      if (t.name === "t") inText = true;
    });
    xml.on("text", text => { if (inText) label += text; });
    xml.on("closetag", t => {
      if (t.name === "t") inText = false;
      if (t.name === "si") strings.push(label);
    });
    xml.write(shared).close();
  }

  let month = "";
  let header = false;
  let n = 0, column = -1;
  let cells: string[] = [];
  let type = "", raw = "", capturing = false;
  const rows: ReportRow[] = [];
  const seen = new Set<string>();
  const worksheet = parser();
  worksheet.on("opentag", ({ name, attributes }) => {
    if (name === "row") {
      if (!Number.isInteger(+attributes.r) || +attributes.r <= n) throw new ReportError("Нарушен порядок строк.");
      n = +attributes.r;
      cells = [];
    } else if (name === "c") {
      if (!/^[A-R]\d+$/.test(attributes.r) || +attributes.r.slice(1) !== n) throw new ReportError("Неожиданный столбец в строке " + n);
      column = attributes.r.charCodeAt(0) - 65;
      type = attributes.t;
      raw = "";
    } else if (name === "v" || name === "t") capturing = true;
    else if (name === "f") throw new ReportError("Нужен исходный отчёт Ozon без формул.");
  });
  worksheet.on("text", t => { if (capturing) raw += t; });
  worksheet.on("closetag", ({ name }) => {
    if (name === "v" || name === "t") capturing = false;
    if (name === "c") {
      if (cells[column] !== undefined) throw new ReportError("Повтор ячейки в строке " + n);
      const value = type === "s" ? strings[Number(raw)] : raw;
      if (value == null) throw new ReportError("Повреждён текст в строке " + n);
      cells[column] = value.trim();
    }
    if (name !== "row") return;
    if (n === 1) month = period(cells[0] ?? "");
    if (n === 3) {
      if (cells[0] !== "Запрос" || metrics.some((metric, i) => cells[i + 1] !== metric.title)) {
        throw new ReportError("Столбцы отличаются от отчёта Ozon «Все показатели». Проверьте выгрузку.");
      }
      header = true;
    }
    if (n < 5 || !cells.some(Boolean)) return;
    const key = queryKey(cells[0] ?? "");
    if (!key || key.length > 1024 || seen.has(key)) throw new ReportError("Пустой или повторный запрос в строке " + n);
    seen.add(key);
    const row: ReportRow = [cells[0]];
    for (let i = 1; i <= metrics.length; i++) {
      const text = cells[i];
      if (i > 1 && (text === "—" || text === "-")) {
        row.push(null);
        continue;
      }
      if (!text || !/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text) || !Number.isFinite(+text) ||
          (i === 1 && (!Number.isSafeInteger(+text) || +text < 0))) {
        throw new ReportError("Проверьте значение «" + metrics[i - 1].title + "» в строке " + n);
      }
      // A rounded "-0" in Ozon's dynamics is the same numeric zero in JSON.
      row.push(Number(text) || 0);
    }
    rows.push(row);
  });
  worksheet.write(part("worksheets/sheet1")).close();
  if (!month || !header || !rows.length) throw new ReportError("Не найдены период, заголовки или данные отчёта.");
  return { month, rows };
}

export function parseReport(input: Uint8Array) {
  if (input.length > maxFileBytes) throw new ReportError("Выберите файл до 4 МБ.");
  try { return read(input); }
  catch (error) {
    if (error instanceof ReportError) throw error;
    throw new ReportError("Не удалось прочитать XLSX. Выберите исходный файл Ozon.");
  }
}

// The 7/28-day columns can change on re-export. Keep the first snapshot for
// existing queries, and only extend the coverage of a month with new queries.
export function mergeRows(existing: ReportRow[], incoming: ReportRow[]) {
  const byKey = new Map(existing.map(row => [queryKey(row[0]), row]));
  for (const row of incoming) {
    const key = queryKey(row[0]);
    const prior = byKey.get(key);
    if (!prior) byKey.set(key, row);
    else if (prior.some((value, i) => i > 0 && i !== 2 && i !== 3 && value !== row[i])) {
      throw new ReportError("За этот месяц отличаются данные по запросу «" + row[0] + "». Файл не добавлен.");
    }
  }
  return [...byKey.values()];
}
