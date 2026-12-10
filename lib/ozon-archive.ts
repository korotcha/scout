import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { getPool } from "@/db";
import { getObjectStore } from "./object-store";
import { mergeRows, parseReport, ReportError } from "./ozon-xlsx";
import type { Report, ReportInfo } from "./ozon-history";

const prefix = "ozon/queries/v1/month/";
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function listMonths(): Promise<ReportInfo[]> {
  const { rows } = await getPool().query(
    "SELECT metadata_json, etag FROM object_store WHERE object_key LIKE $1 ORDER BY object_key", [prefix + "%"]);
  return rows.map(row => {
    const { month, count } = JSON.parse(row.metadata_json);
    return { month, count, etag: row.etag };
  });
}

export function getMonth(month: string) {
  return getObjectStore().get(prefix + month);
}

export async function addReport(name: string, input: Uint8Array) {
  const { month, rows } = parseReport(input);
  const hash = sha256(input);
  const key = prefix + month;
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    // Serialise imports even when there is no row for this month yet.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
    const { rows: [current] } = await client.query("SELECT body FROM object_store WHERE object_key = $1", [key]);
    const previous: Report | undefined = current && JSON.parse(gunzipSync(current.body).toString("utf8"));
    const merged = mergeRows(previous?.rows ?? [], rows);
    const added = merged.length - (previous?.rows.length ?? 0);
    const count = merged.length;
    if (added) {
      const bytes = gzipSync(JSON.stringify({ month, rows: merged }));
      if (bytes.length > 4 * 1024 * 1024) throw new ReportError("Месячная выгрузка слишком велика для просмотра.");
      const stamp = new Date().toISOString();
      const insert = "INSERT INTO object_store (object_key, body, content_type, etag, metadata_json, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)";
      await client.query(insert + " ON CONFLICT (object_key) DO NOTHING", [
        "ozon/queries/v1/source/" + hash + ".xlsx", Buffer.from(input),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", hash,
        JSON.stringify({ name, month, count: rows.length, added }), stamp,
      ]);
      await client.query(insert + " ON CONFLICT (object_key) DO UPDATE SET body=excluded.body, etag=excluded.etag, metadata_json=excluded.metadata_json, updated_at=excluded.updated_at", [
        key, bytes, "application/gzip", sha256(bytes), JSON.stringify({ month, count }), stamp,
      ]);
    }
    await client.query("COMMIT");
    return { month, count, added, skipped: rows.length - added };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
