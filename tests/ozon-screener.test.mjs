import { test } from "node:test";
import assert from "node:assert/strict";
import { makeIndex } from "../lib/ozon-history.ts";
import { availableFilters, competitionPoint, emptyCatalog, ozonRows, ozonState, parseSupplyTable, ratio } from "../lib/ozon-screener.ts";
import { selectScreenerRows } from "../lib/screener.ts";
import { GET, POST } from "../app/api/ozon/supply/route.ts";

const entries = makeIndex([
  { month: "2025-11", rows: [["Чай", 100000], ["архив", 12]] },
  { month: "2026-09", rows: [["редкий", 10]] },
  { month: "2026-10", rows: [["чай", 150000]] },
  { month: "2026-11", rows: [["чай", 180000], ["редкий", 20]] },
]);
const sku = { ...emptyCatalog(), counts: [["2025-11", "чай", 20000], ["2026-11", "чай", 24000]], subjects: [["чай", "Чай листовой"]] };
const top = [
  competitionPoint("Чай", "2025-11", { word: "чай", results: 0, items: 400, sellers: 45 }),
  competitionPoint("чай", "2026-11", { word: "чай", results: 0, items: 200, sellers: 28 }),
];
test("Ozon screener uses only rows in the current month, exact month lags and raw ratios", () => {
  const rows = ozonRows(entries, "2026-11", sku, top, "sku");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].subject, "Чай листовой");
  assert.equal(rows[0].frequency, 180000);
  assert.equal(rows[0].perArticle, 7.5);
  assert.equal(rows[0].yoyPressure, 0.5);
  assert.equal(rows[0].yoyDemand, 0.8);
  assert.ok(Math.abs(rows[0].mom - 0.2) < 1e-10);
  assert.equal(rows[1].mom, null);
  assert.equal(rows[1].yoyDemand, null);
  assert.equal(ratio(1, 0), null);
  assert.equal(ratio(0, 13), 0);
  assert.equal(selectScreenerRows(rows, ozonState()).length, 2);
  assert.equal(selectScreenerRows(rows, { ...ozonState(), filters: availableFilters(rows) }).length, 1);
});
test("MPStats results of zero stay missing. The top cohort is never mixed with full results or verified SKUs", () => {
  const full = ozonRows(entries, "2026-11", sku, top, "results")[0];
  assert.equal(full.articles, null);
  assert.equal(full.perArticle, null);
  assert.equal(full.yoyPressure, null);
  const sample = ozonRows(entries, "2026-11", sku, top, "top")[0];
  assert.equal(sample.articles, 200);
  assert.equal(sample.perArticle, 900);
  assert.equal(sample.yoyPressure, 2.6);
  const incomplete = ozonRows(entries, "2026-11", sku, [{ ...top[1], results: 50 }], "results")[0];
  assert.equal(incomplete.articles, 50);
  assert.equal(incomplete.yoyPressure, null);
  assert.throws(() => competitionPoint("Чай", "2026-01", { word: "другое", results: 23 }));
  assert.throws(() => competitionPoint("Чай", "2026-01", { word: "Чай", count: 10 }));
});
test("Filters leave unsupported metrics off, including periods without year-ago data", () => {
  const rows = ozonRows(entries, "2026-09", emptyCatalog(), [], "sku");
  assert.equal(selectScreenerRows(rows, { ...ozonState(), filters: availableFilters(rows) }).length, 1);
  assert.equal(availableFilters(rows).yoyPressure.enabled, false);
});
test("Excel paste permits category alone and rejects ambiguous, blank, zero and duplicate counts", () => {
  const parsed = parseSupplyTable("Месяц\tЗапрос\tАртикулов\tПредмет Ozon\n2025-11\tЧай\t20 000\tЧай\n2026-11\tСапоги\t\tОбувь");
  assert.equal(parsed[0].count, 20000);
  assert.equal(parsed[1].subject, "Обувь");
  assert.equal(parsed[1].count, undefined);
  for (const text of ["", "2026-11\tчай\t0", "2026-11\tчай\t34.5", "2026-13\tчай\t17",
    "2026-11\tчай\t123\n2026-11\tЧАЙ\t156"]) assert.throws(() => parseSupplyTable(text));
});
test("Competition reports require authentication, same origin and valid request data", async () => {
  const url = "https://scout.test/api/ozon/supply";
  const headers = { "oai-authenticated-user-id": "scout-owner", host: "scout.test", "content-type": "application/json", origin: "https://scout.test" };
  assert.equal((await GET(new Request(url))).status, 403);
  assert.equal((await POST(new Request(url, { method: "POST", headers: { ...headers, origin: "https://other.test" }, body: "{}" }))).status, 403);
  assert.equal((await POST(new Request(url, { method: "POST", headers, body: "{}" }))).status, 400);
});
