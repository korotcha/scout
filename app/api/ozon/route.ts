import { addReport, getMonth, listMonths } from "@/lib/ozon-archive";
import { maxFileBytes, ReportError } from "@/lib/ozon-xlsx";

export const runtime = "nodejs";
const fail = (error: string, status: number) => Response.json({ error }, { status });
const owner = (request: Request) => request.headers.get("oai-authenticated-user-id") === "scout-owner";

export async function GET(request: Request) {
  if (!owner(request)) return fail("Требуется вход владельца.", 403);
  const month = new URL(request.url).searchParams.get("month");
  try {
    if (month === null) {
      return Response.json({ months: await listMonths() }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (!/^20\d\d-(0[1-9]|1[012])$/.test(month)) return fail("Некорректный месяц.", 400);
    const file = await getMonth(month);
    if (!file) return fail("Отчёт за месяц не найден.", 404);
    const headers = {
      "Cache-Control": "private, no-cache",
      "Vary": "Authorization",
      "ETag": '"' + file.etag + '"',
    };
    if (request.headers.get("if-none-match") === headers.ETag) return new Response(null, { status: 304, headers });
    return new Response(new Uint8Array(file.body), { headers: {
      ...headers, "Content-Type": "application/json", "Content-Encoding": "gzip",
    } });
  } catch {
    return fail("Не удалось прочитать архив Ozon. Повторите загрузку.", 503);
  }
}

export async function POST(request: Request) {
  if (!owner(request)) return fail("Требуется вход владельца.", 403);
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  // Next can rewrite the internal URL to localhost. Use the browser-facing Host.
  if (!origin || origin !== url.protocol + "//" + request.headers.get("host") ||
      request.headers.get("x-scout-import") !== "ozon") {
    return fail("Откройте импорт на странице SCOUT.", 403);
  }
  const name = url.searchParams.get("name")?.trim();
  if (!name || name.length > 250 || !/\.xlsx$/i.test(name) || !request.body) return fail("Выберите файл XLSX.", 400);
  const size = Number(request.headers.get("content-length"));
  if (!size || size > maxFileBytes) return fail("Выберите непустой файл до 4 МБ.", 413);
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    const result = await addReport(name, bytes);
    return Response.json(result, { status: result.added ? 201 : 200 });
  } catch (error) {
    if (error instanceof ReportError) return fail(error.message, 422);
    return fail("Не удалось сохранить файл. Повторите импорт.", 503);
  }
}
