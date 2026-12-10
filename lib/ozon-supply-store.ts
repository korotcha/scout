import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { getPool } from "@/db";
import { getObjectStore } from "./object-store";
import { decryptKey } from "./connection-crypto";
import { readLimited } from "./mpstats-check";
import { getMonth } from "./ozon-archive";
import { queryKey, type Report } from "./ozon-history";
import { competitionPoint, emptyCatalog, parseSupplyTable, supplyKey, type Competition, type OzonCatalog } from "./ozon-screener";

const catalogKey = "ozon/queries/v1/catalog";
const infoPrefix = "ozon/queries/v1/mpstats/";
const store = getObjectStore();
export class SupplyError extends Error {}
const sha = (data: string) => createHash("sha256").update(data).digest("hex");
export const reportKey = (query: string, month: string) => infoPrefix + month + "/" + sha(queryKey(query));

export async function readCatalog() {
  const obj = await store.get(catalogKey);
  return { catalog: obj ? await obj.json<OzonCatalog>() : emptyCatalog(), revision: obj?.etag ?? "" };
}

export async function listCompetition() {
  const { rows } = await getPool().query("SELECT body FROM object_store WHERE object_key LIKE $1 ORDER BY object_key", [infoPrefix + "%"]);
  return rows.map(row => JSON.parse(Buffer.from(row.body).toString("utf8")) as Competition);
}

async function checkPhrases(month: string, queries: string[]) {
  const file = await getMonth(month);
  if (!file) throw new SupplyError("Сначала добавьте отчёт Ozon за " + month + ".");
  const archive: Report = JSON.parse(gunzipSync(file.body).toString("utf8"));
  const names = new Set(archive.rows.map(row => queryKey(row[0])));
  const missing = queries.find(query => !names.has(queryKey(query)));
  if (missing) throw new SupplyError("В отчёте за " + month + " нет фразы «" + missing + "».");
}

type Update = { action: "import"; text: string } | { action: "hide"; changes: { subject: string; active: boolean }[] };
export async function updateCatalog(update: Update, revision: string) {
  const saved = await readCatalog();
  if (saved.revision !== revision) throw new SupplyError("Данные изменились. Обновите страницу перед сохранением.");
  const catalog = saved.catalog;
  if (update.action === "hide") {
    const hidden = new Set(catalog.hidden);
    const known = new Set(catalog.subjects.map(([, subject]) => subject));
    for (const { subject, active } of update.changes) {
      if (!known.has(subject) && active) throw new SupplyError("Предмет отсутствует в справочнике Ozon.");
      if (active) hidden.add(subject); else hidden.delete(subject);
    }
    catalog.hidden = [...hidden];
  } else {
    let rows;
    try { rows = parseSupplyTable(update.text); }
    catch (error) { throw new SupplyError((error as Error).message); }
    const groups = new Map<string, string[]>();
    for (const row of rows) {
      if (!groups.has(row.month)) groups.set(row.month, []);
      groups.get(row.month)!.push(row.query);
    }
    for (const [month, queries] of groups) await checkPhrases(month, queries);
    const categories = new Map(catalog.subjects);
    const counts = new Map(catalog.counts.map(row => [supplyKey(row[0], row[1]), row]));
    for (const { month, query, count, subject } of rows) {
      const key = queryKey(query), id = supplyKey(month, query);
      if (subject && categories.has(key) && categories.get(key) !== subject) throw new SupplyError("Разные предметы для «" + query + "». Проверьте данные.");
      if (count && counts.has(id) && counts.get(id)![2] !== count) throw new SupplyError("Уже есть другое число артикулов за " + month + " для «" + query + "».");
      if (subject) categories.set(key, subject);
      if (count) counts.set(id, [month, key, count]);
    }
    catalog.subjects = [...categories];
    catalog.counts = [...counts.values()];
  }
  const text = JSON.stringify(catalog), etag = sha(text), now = new Date().toISOString();
  const result = revision
    ? await getPool().query("UPDATE object_store SET body=$1, etag=$2, updated_at=$3 WHERE object_key=$4 AND etag=$5", [Buffer.from(text), etag, now, catalogKey, revision])
    : await getPool().query("INSERT INTO object_store(object_key,body,content_type,etag,metadata_json,created_at,updated_at) VALUES($1,$2,'application/json',$3,'{}',$4,$4) ON CONFLICT DO NOTHING", [catalogKey, Buffer.from(text), etag, now]);
  if (!result.rowCount) throw new SupplyError("Данные изменились. Обновите страницу перед сохранением.");
  return { catalog, revision: etag };
}

async function fetchCompetition(query: string, month: string) {
  let token = process.env.MPSTATS_API_KEY;
  if (!token) {
    const { rows: [connection] } = await getPool().query("SELECT encrypted_key FROM api_connections WHERE provider = 'mpstats'");
    if (connection?.encrypted_key) token = await decryptKey(connection.encrypted_key,
      process.env.INTEGRATION_ENCRYPTION_KEY ?? process.env.SCOUT_PASSWORD ?? "", "market-radar:mpstats:v1");
  }
  if (!token) throw new SupplyError("Подключите MPStats для получения данных о выдаче.");
  const url = new URL("https://mpstats.io/api/analytics/v1/oz/keywords/info");
  url.searchParams.set("keyword", query);
  url.searchParams.set("d1", month + "-01");
  url.searchParams.set("d2", new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10));
  const res = await fetch(url, { headers: { "X-Mpstats-TOKEN": token, Accept: "application/json" },
    signal: AbortSignal.timeout(20000), redirect: "manual", cache: "no-store" });
  if (!res.ok) {
    if (res.status === 422) throw new SupplyError("MPStats не вернул отчёт за " + month + ". Проверьте доступность периода.");
    if (res.status === 429) throw new SupplyError("Достигнут лимит MPStats. Продолжите позже.");
    throw new SupplyError("MPStats не разрешил запрос или недоступен. Код " + res.status + ".");
  }
  try { return competitionPoint(query, month, JSON.parse(await readLimited(res.body, 150000))); }
  catch { throw new SupplyError("Не удалось проверить ответ MPStats. Данные не сохранены."); }
}

export async function loadCompetition(query: string, month: string) {
  const key = reportKey(query, month);
  const cached = await store.get(key);
  if (cached) return cached.json<Competition>();
  await checkPhrases(month, [query]);
  const lease = crypto.randomUUID();
  const now = new Date().toISOString();
  const db = getPool();
  const lock = await db.query(
    "INSERT INTO query_analysis_jobs (query_key, object_key, lease_until, lease_id, updated_at) VALUES ($1,$1,$2,$3,$4) ON CONFLICT(query_key) DO UPDATE SET lease_until=excluded.lease_until, lease_id=excluded.lease_id, updated_at=excluded.updated_at WHERE query_analysis_jobs.lease_until IS NULL OR query_analysis_jobs.lease_until < $4 RETURNING query_key",
    [key, new Date(Date.now() + 60000).toISOString(), lease, now]);
  if (!lock.rowCount) throw new SupplyError("Эта сводка уже загружается. Обновите страницу через минуту.");
  try {
    const raced = await store.get(key);
    if (raced) return raced.json<Competition>();
    const point = await fetchCompetition(query, month);
    await store.put(key, JSON.stringify(point), { onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType: "application/json" } });
    return point;
  } finally {
    await db.query("DELETE FROM query_analysis_jobs WHERE query_key=$1 AND lease_id=$2", [key, lease]);
  }
}
