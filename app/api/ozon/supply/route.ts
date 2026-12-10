import { z } from "zod";
import { readLimited } from "@/lib/mpstats-check";
import { listCompetition, loadCompetition, readCatalog, SupplyError, updateCatalog } from "@/lib/ozon-supply-store";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const owner = (request: Request) => request.headers.get("oai-authenticated-user-id") === "scout-owner";
const revision = z.string().max(64);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("load"), query: z.string().trim().min(1).max(500), month: z.string().regex(/^20\d\d-(0[1-9]|1[012])$/) }),
  z.object({ action: z.literal("import"), text: z.string().min(1), revision }),
  z.object({ action: z.literal("hide"), changes: z.array(z.object({ subject: z.string().min(1).max(250), active: z.boolean() })).min(1).max(5000), revision }),
]);
export const maxDuration = 60;
export async function GET(request: Request) {
  if (!owner(request)) return json({ error: "Требуется вход владельца." }, 403);
  try {
    const [saved, reports] = await Promise.all([readCatalog(), listCompetition()]);
    return json({ ...saved, reports });
  } catch { return json({ error: "Не удалось открыть справочник Ozon." }, 503); }
}
export async function POST(request: Request) {
  if (!owner(request) || request.headers.get("origin") !== new URL(request.url).protocol + "//" + request.headers.get("host") ||
      !request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Требуется вход в SCOUT." }, 403);
  let parsed;
  try { parsed = schema.safeParse(JSON.parse(await readLimited(request.body, 4000000))); }
  catch { return json({ error: "Проверьте формат. Максимум 4 МБ за раз." }, 400); }
  if (!parsed.success) return json({ error: "Проверьте параметры запроса." }, 400);
  try {
    const data = parsed.data;
    if (data.action === "load") return json({ point: await loadCompetition(data.query, data.month) });
    return json(await updateCatalog(data, data.revision));
  } catch (error) {
    return error instanceof SupplyError ? json({ error: error.message }, 422) :
      json({ error: "Не удалось получить или сохранить сводку Ozon. Повторите позже." }, 503);
  }
}
