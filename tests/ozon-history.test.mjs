import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { calendar, change, comparisonMonths, makeIndex, metrics, valueAt } from "../lib/ozon-history.ts";
import { mergeRows, parseReport, ReportError } from "../lib/ozon-xlsx.ts";
import { GET, POST } from "../app/api/ozon/route.ts";

function workbook({ dates = "01.02.2024 - 29.02.2024", title = "Все показатели", changeHeader = false, duplicate = false, amount = 100 } = {}) {
  const labels = ["Период: " + dates, "Запрос", ...metrics.map(m => m.title), "кофе &amp; чай", "-"];
  if (changeHeader) labels[3] = "Другой показатель";
  const cell = (i, n, text, shared) => '<c r="' + String.fromCharCode(i + 65) + n + '"' + (shared ? ' t="s"' : '') + '><v>' + text + '</v></c>';
  const row = (n, data) => '<row r="' + n + '">' + data + '</row>';
  const data = n => row(n, cell(0, n, 19, true) + [amount, 20, "-0", 20, 0.2, 10, 0.1, 1205.34, 120.53, 2.4, 2, 0, 0, 1, 0.01, 0, 0]
    .map((v, i) => cell(i + 1, n, v, i === 1)).join(""));
  return zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="' + title + '"/></sheets></workbook>'),
    "xl/sharedStrings.xml": strToU8("<sst>" + labels.map(v => "<si><t>" + v + "</t></si>").join("") + "</sst>"),
    "xl/worksheets/sheet1.xml": strToU8("<worksheet><sheetData>" + row(1, cell(0, 1, 0, true)) +
      row(3, Array.from({ length: 18 }, (_, i) => cell(i, 3, i + 1, true)).join("")) +
      data(5) + (duplicate ? data(6) : "") + "</sheetData></worksheet>"),
  });
}

test("Ozon imports a full calendar month and preserves decimals, missing data and zero", () => {
  const parsed = parseReport(workbook());
  assert.equal(parsed.month, "2024-02");
  assert.deepEqual(parsed.rows, [["кофе & чай", 100, null, 0, 20, 0.2, 10, 0.1, 1205.34, 120.53, 2.4, 2, 0, 0, 1, 0.01, 0, 0]]);
});

test("Ozon rejects rolling periods, unsupported sheets, duplicate queries and corrupt data", () => {
  for (const options of [{ dates: "02.03.2026 - 31.03.2026" }, { dates: "01.02.2025 - 29.02.2025" },
    { dates: "01.02.2025 - 31.03.2025" }, { title: "Сезонность" }, { changeHeader: true },
    { duplicate: true }, { amount: "н/д" }]) assert.throws(() => parseReport(workbook(options)), ReportError);
  assert.throws(() => parseReport(new Uint8Array([1, 2, 3])), ReportError);
});

test("Repeated exports extend coverage without adding overlapping values or rewriting rolling metrics", () => {
  const a = [["Кофе  в зернах", 150, 0.3, 0.1, 70]];
  const b = [["кофе в зернах", 150, 0.5, 0, 70], ["Чай", 14, 0, null, 2]];
  assert.deepEqual(mergeRows(a, b), [...a, b[1]]);
  assert.deepEqual(mergeRows(a, a), a);
  assert.throws(() => mergeRows(a, [["кофе в зернах", 149, 0, 0, 70]]), ReportError);
  assert.throws(() => mergeRows(a, [["кофе в зернах", 150, 0, 0, 79]]), ReportError);
});

test("Archive keeps missing months as gaps, handles year boundaries and matches the same month last year", () => {
  assert.deepEqual(calendar("2025-11", "2026-02"), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(comparisonMonths(["2025-11", "2026-10", "2026-11"]), ["2025-11", "2026-11"]);
  assert.deepEqual(comparisonMonths(["2026-03", "2026-04"]), ["2026-03", "2026-04"]);
  const list = makeIndex([{ month: "2025-10", rows: [["чай", 100], ["кофе", 101]] }, { month: "2026-10", rows: [["Чай", 120], ["какао", 14]] }]);
  assert.equal(list.length, 3);
  assert.equal(valueAt(list[0], "2026-10"), 120);
  assert.equal(valueAt(list[1], "2026-10"), null);
  assert.equal(change(100, 120), 20);
  assert.equal(change(null, 120), null);
  assert.equal(change(100, 0), -100);
  assert.equal(change(0, 120), null);
  assert.ok(Math.abs(change(0.10, 0.12, 6) - 2) < 1e-9);
});

test("Private archive rejects anonymous reads, cross-origin writes and malformed month keys", async () => {
  const url = "https://scout.test/api/ozon";
  assert.equal((await GET(new Request(url))).status, 403);
  const headers = { "oai-authenticated-user-id": "scout-owner", host: "scout.test" };
  assert.equal((await GET(new Request(url + "?month=2026-22", { headers }))).status, 400);
  assert.equal((await POST(new Request(url, { method: "POST", headers: { ...headers, origin: "https://wrong.test", "x-scout-import": "ozon" } }))).status, 403);
});
