// Leitura das planilhas do Seller Center da Shopee (sem rede, sem banco: só entra
// arquivo, sai dado). Dois tipos de arquivo:
//   - Excel "shop-stats" (<usuario>.shopee-shop-stats.AAAAMMDD-AAAAMMDD.xlsx): vendas
//     dia a dia (pedido feito x produto pago), origem das vendas e ranking de produtos.
//   - CSV "Relatório de Todos os Anúncios CPC": um total por anúncio no período.
// Os dois usam formatos de número diferentes (Excel em pt-BR "1.234,56"; CSV em
// "1234.56"), por isso cada um tem o seu conversor, sem adivinhar.
import { unzipSync, strFromU8 } from "fflate";

export type Basis = "placed" | "paid";

export type DailyRow = {
  metric_date: string;
  basis: Basis;
  sales: number | null;
  sales_before_discounts: number | null;
  orders: number | null;
  sales_per_order: number | null;
  product_clicks: number | null;
  visitors: number | null;
  conversion_rate: number | null;
  cancelled_orders: number | null;
  cancelled_sales: number | null;
  refunded_orders: number | null;
  refunded_sales: number | null;
  buyers: number | null;
  new_buyers: number | null;
  existing_buyers: number | null;
  potential_buyers: number | null;
  repeat_purchase_rate: number | null;
};

export type SummaryRow = {
  basis: Basis;
  sales: number | null;
  sales_product_cards: number | null;
  sales_lives: number | null;
  sales_videos: number | null;
  sales_affiliate: number | null;
  sales_ads: number | null;
};

export type ProductSource = "card" | "live" | "video" | "affiliate" | string;

export type ProductRow = {
  basis: Basis;
  source: ProductSource;
  rank: number;
  item_id: string;
  product_name: string | null;
  item_status: string | null;
  sales_share: number | null;
  sales: number | null;
  impressions: number | null;
  clicks: number | null;
  orders: number | null;
  units: number | null;
  ctr: number | null;
  conversion_rate: number | null;
  sales_per_order: number | null;
  buyers: number | null;
};

export type ShopStatsParsed = {
  kind: "shop_stats";
  username: string | null; // do nome do arquivo
  period_start: string;
  period_end: string;
  daily: DailyRow[];
  summaries: SummaryRow[];
  products: ProductRow[];
};

export type AdRow = {
  position: number | null;
  ad_name: string | null;
  status: string | null;
  ad_type: string | null;
  product_id: string | null;
  bidding_method: string | null;
  impressions: number | null;
  clicks: number | null;
  ctr: number | null;
  conversions: number | null;
  direct_conversions: number | null;
  items_sold: number | null;
  gmv: number | null;
  direct_revenue: number | null;
  spend: number | null;
  roas: number | null;
  acos: number | null;
};

export type AdsParsed = {
  kind: "ads";
  username: string | null;
  shop_name: string | null;
  shop_id: string | null;
  period_start: string;
  period_end: string;
  items: AdRow[];
};

export type ParsedShopeeFile = ShopStatsParsed | AdsParsed;

export class ShopeeParseError extends Error {}

// ---------------------------------------------------------------------------
// Conversores
// ---------------------------------------------------------------------------

/** "1.234,56" -> 1234.56 ; "4,31%" -> 4.31 ; "-"/"" -> null (formato pt-BR do Excel). */
export function parsePtNumber(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const s = String(raw).trim().replace(/%$/, "").replace(/\s/g, "");
  if (s === "" || s === "-") return null;
  if (!/^-?[\d.]*,?\d*$/.test(s)) return null;
  const n = Number(s.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** "1234.56" -> 1234.56 ; "2.81%" -> 2.81 ; "-" -> null (formato do CSV de anúncios). */
export function parseEnNumber(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const s = String(raw).trim().replace(/%$/, "");
  if (s === "" || s === "-") return null;
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const intOrNull = (n: number | null): number | null => (n == null ? null : Math.round(n));

/** "05/10/2026" -> "2026-10-05" (null se não for uma data válida). */
export function brDateToIso(raw: string | null | undefined): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(String(raw ?? "").trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** "01/10/2026-31/10/2026" ou "01/10/2026 - 31/10/2026" -> { start, end } */
export function parsePeriod(raw: string | null | undefined): { start: string; end: string } | null {
  const m = /(\d{2}\/\d{2}\/\d{4})\s*-\s*(\d{2}\/\d{2}\/\d{4})/.exec(String(raw ?? ""));
  if (!m) return null;
  const start = brDateToIso(m[1]);
  const end = brDateToIso(m[2]);
  return start && end ? { start, end } : null;
}

// ---------------------------------------------------------------------------
// Detecção pelo nome do arquivo (o conteúdo é a palavra final)
// ---------------------------------------------------------------------------

export function detectKindFromName(fileName: string): "shop_stats" | "ads" | null {
  const n = fileName.trim().toLowerCase();
  if (n.endsWith(".xlsx") && n.includes("shopee-shop-stats")) return "shop_stats";
  if (n.endsWith(".csv")) return "ads";
  return null;
}

/** Usuário da loja que vem no começo do nome: "vemvem_market.shopee-shop-stats.2026…xlsx". */
export function usernameFromFileName(fileName: string): string | null {
  const m = /^(.+?)\.shopee-shop-stats\./i.exec(fileName.trim());
  return m?.[1] ? m[1].toLowerCase() : null;
}

// ---------------------------------------------------------------------------
// XLSX: abre o zip, lê textos compartilhados e as linhas de cada aba
// ---------------------------------------------------------------------------

type Sheet = { name: string; rows: string[][] };

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

function textOfSi(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += decodeXml(m[1] ?? "");
  return out;
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(bytes: Uint8Array): Sheet[] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new ShopeeParseError("O arquivo não é um Excel (.xlsx) válido.");
  }
  const get = (path: string): string | null => {
    const f = files[path];
    return f ? strFromU8(f) : null;
  };

  const workbook = get("xl/workbook.xml");
  const rels = get("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) throw new ShopeeParseError("O arquivo não é um Excel (.xlsx) válido.");

  const shared: string[] = [];
  const ssXml = get("xl/sharedStrings.xml");
  if (ssXml) for (const m of ssXml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) shared.push(textOfSi(m[1] ?? ""));

  const relTarget = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const attrs = m[1] ?? "";
    const id = /\bId="([^"]+)"/.exec(attrs)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(attrs)?.[1];
    if (id && target) relTarget.set(id, target);
  }

  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attrs = m[1] ?? "";
    const name = decodeXml(/\bname="([^"]*)"/.exec(attrs)?.[1] ?? "");
    const rid = /\br:id="([^"]+)"/.exec(attrs)?.[1] ?? /\bid="([^"]+)"/.exec(attrs)?.[1];
    const target = rid ? relTarget.get(rid) : undefined;
    if (!target) continue;
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    const xml = get(path);
    if (!xml) continue;

    const rows: string[][] = [];
    for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const cm of (rm[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs2 = cm[1] ?? "";
        const ref = /\br="([A-Z]+\d+)"/.exec(attrs2)?.[1];
        if (!ref) continue;
        const type = /\bt="([^"]+)"/.exec(attrs2)?.[1];
        const body = cm[2] ?? "";
        let value = "";
        if (type === "inlineStr") value = textOfSi(body);
        else {
          const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
          if (v != null) value = type === "s" ? (shared[Number(v)] ?? "") : decodeXml(v);
        }
        cells[colIndex(ref)] = value;
      }
      rows.push(Array.from(cells, (c) => c ?? ""));
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

// ---------------------------------------------------------------------------
// Excel shop-stats
// ---------------------------------------------------------------------------

const DAILY_COLUMNS: Record<string, keyof Omit<DailyRow, "metric_date" | "basis">> = {
  "Vendas (BRL)": "sales",
  "Vendas Sem os Descontos da Shopee": "sales_before_discounts",
  Pedidos: "orders",
  "Vendas por Pedido": "sales_per_order",
  "Cliques Por Produto": "product_clicks",
  Visitantes: "visitors",
  "Taxa de Conversão de Pedidos": "conversion_rate",
  "Pedidos Cancelados": "cancelled_orders",
  "Vendas Canceladas": "cancelled_sales",
  "Pedidos Devolvidos / Reembolsados": "refunded_orders",
  "Vendas Devolvidas / Reembolsadas": "refunded_sales",
  "# de compradores": "buyers",
  "# de novos compradores": "new_buyers",
  "# de compradores existentes": "existing_buyers",
  "# de compradores em potencial": "potential_buyers",
  "Repetir Índice de Compras": "repeat_purchase_rate",
};
const INTEGER_DAILY = new Set([
  "orders", "product_clicks", "visitors", "cancelled_orders", "refunded_orders",
  "buyers", "new_buyers", "existing_buyers", "potential_buyers",
]);

const DAILY_REQUIRED = ["Data", "Vendas (BRL)", "Pedidos", "Visitantes"];

function productSourceFromTitle(title: string): ProductSource {
  const t = title.trim().toLowerCase();
  if (t === "card do produto") return "card";
  if (t === "lives" || t === "live") return "live";
  if (t.startsWith("vídeo") || t.startsWith("video")) return "video";
  if (t.startsWith("afiliado")) return "affiliate";
  return t.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "outro";
}

function basisFromLabel(label: string | undefined): Basis | null {
  const l = (label ?? "").trim().toLowerCase();
  if (l === "pedido feito") return "placed";
  if (l === "produto pago") return "paid";
  return null;
}

function headerMap(header: string[]): Map<string, number> {
  const map = new Map<string, number>();
  header.forEach((h, i) => {
    const key = h.trim();
    if (key && !map.has(key)) map.set(key, i);
  });
  return map;
}

export function parseShopStats(bytes: Uint8Array, fileName = ""): ShopStatsParsed {
  const sheets = readXlsx(bytes);
  const daily: DailyRow[] = [];
  const summaries: SummaryRow[] = [];
  const products: ProductRow[] = [];
  let period: { start: string; end: string } | null = null;

  // Abas diárias: "Pedido Feito" (placed) e "Produto Pago" (paid).
  for (const sheet of sheets) {
    const basis = basisFromLabel(sheet.name);
    if (!basis) continue;
    const headerRow = sheet.rows.find((r) => r[0]?.trim() === "Data");
    if (!headerRow) continue;
    const cols = headerMap(headerRow);
    const missing = DAILY_REQUIRED.filter((c) => !cols.has(c));
    if (missing.length > 0) {
      throw new ShopeeParseError(
        `Colunas diferentes do esperado na aba "${sheet.name}": faltam ${missing.join(", ")}.`,
      );
    }
    for (const row of sheet.rows) {
      const first = (row[0] ?? "").trim();
      const p = parsePeriod(first);
      if (p && !brDateToIso(first)) {
        period = period ?? p;
        continue; // linha de total do período
      }
      const date = brDateToIso(first);
      if (!date || first.length !== 10) continue;
      const out: Record<string, unknown> = { metric_date: date, basis };
      for (const [header, field] of Object.entries(DAILY_COLUMNS)) {
        const idx = cols.get(header);
        const n = idx == null ? null : parsePtNumber(row[idx]);
        out[field] = INTEGER_DAILY.has(field) ? intOrNull(n) : n;
      }
      daily.push(out as DailyRow);
    }
  }

  // Abas de origem das vendas (resumo) e de produtos: o tipo do pedido vem na linha 2.
  for (const sheet of sheets) {
    const [head, values] = [sheet.rows[0], sheet.rows[1]];
    if (!head || !values) continue;
    const typeIdx = head.findIndex((h) => h.trim() === "Tipo de Pedido");
    if (typeIdx < 0) continue;
    const basis = basisFromLabel(values[typeIdx]);
    if (!basis) continue;
    const cols = headerMap(head);
    const num = (name: string) => {
      const i = cols.get(name);
      return i == null ? null : parsePtNumber(values[i]);
    };
    period = period ?? parsePeriod(values[0]);
    const sales = num("Vendas (BRL)");
    const isProductSheet = sheet.rows.some((r) => r[0]?.trim() === "ID do Item");
    if (!isProductSheet) {
      summaries.push({
        basis,
        sales,
        sales_product_cards: num("Vendas pelos Cards dos Produtos"),
        sales_lives: num("Vendas pelas Lives"),
        sales_videos: num("Vendas pelos Vídeos"),
        sales_affiliate: num("Vendas pelo Afiliado"),
        sales_ads: num("Vendas pelos Anúncios"),
      });
      continue;
    }
    // A aba tem um ranking por origem da venda, cada um com um título e o seu cabeçalho
    // "ID do Item": cards do produto, lives, vídeos e afiliados (os mesmos produtos se repetem).
    let source: ProductSource = "card";
    let pc: Map<string, number> | null = null;
    let rank = 0;
    sheet.rows.forEach((row, ri) => {
      const first = (row[0] ?? "").trim();
      if (first === "ID do Item") {
        pc = headerMap(row);
        rank = 0;
        const title = (sheet.rows[ri - 1]?.[0] ?? "").trim();
        source = productSourceFromTitle(title);
        return;
      }
      if (!pc || !/^\d+$/.test(first)) return;
      const cols = pc;
      const g = (name: string) => {
        const i = cols.get(name);
        return i == null ? null : parsePtNumber(row[i]);
      };
      const text = (name: string) => {
        const i = cols.get(name);
        const v = i == null ? "" : (row[i] ?? "").trim();
        return v === "" ? null : v;
      };
      rank += 1;
      products.push({
        basis,
        source,
        rank,
        item_id: first,
        product_name: text("Produto"),
        item_status: text("Status Atual do Item"),
        sales_share: g("Taxa de Vendas"),
        sales: g("Vendas (BRL)"),
        impressions: intOrNull(g("Impressões de Produto")),
        clicks: intOrNull(g("Cliques Por Produto")),
        orders: g("Pedidos"),
        units: g("Unidades"),
        ctr: g("CTR"),
        conversion_rate: g("Taxa de Conversão de Pedidos"),
        sales_per_order: g("Vendas por Pedido"),
        buyers: intOrNull(g("Compradores")),
      });
    });
  }

  if (daily.length === 0) {
    throw new ShopeeParseError(
      'Não achei as abas "Pedido Feito" / "Produto Pago" com vendas por dia. Este não parece o relatório shop-stats do Seller Center.',
    );
  }
  if (!period) {
    const dates = daily.map((d) => d.metric_date).sort();
    period = { start: dates[0]!, end: dates[dates.length - 1]! };
  }

  return {
    kind: "shop_stats",
    username: usernameFromFileName(fileName),
    period_start: period.start,
    period_end: period.end,
    daily,
    summaries,
    products,
  };
}

// ---------------------------------------------------------------------------
// CSV de anúncios (CPC)
// ---------------------------------------------------------------------------

/** CSV com aspas (RFC 4180): campos entre aspas podem ter vírgula e aspas duplas ("")." */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const ADS_REQUIRED = ["Nome do Anúncio", "Impressões", "Cliques", "GMV", "Despesas"];

export function parseAdsCsv(bytes: Uint8Array): AdsParsed {
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  if (!/an[úu]ncios/i.test(firstLine)) {
    throw new ShopeeParseError(
      "Este CSV não parece o relatório de anúncios da Shopee (\"Relatório de Todos os Anúncios CPC\").",
    );
  }
  const rows = parseCsv(text, text.slice(0, 2000).split(";").length > text.slice(0, 2000).split(",").length ? ";" : ",");

  const meta = (label: string) =>
    rows.find((r) => (r[0] ?? "").trim().toLowerCase() === label.toLowerCase())?.[1]?.trim() ?? null;
  const period = parsePeriod(meta("Período"));
  if (!period) throw new ShopeeParseError("Não achei o período do relatório de anúncios.");

  const headerIdx = rows.findIndex((r) => (r[0] ?? "").trim() === "#");
  if (headerIdx < 0) throw new ShopeeParseError("Não achei o cabeçalho da tabela de anúncios.");
  const cols = headerMap(rows[headerIdx]!);
  const missing = ADS_REQUIRED.filter((c) => !cols.has(c));
  if (missing.length > 0) {
    throw new ShopeeParseError(`Colunas diferentes do esperado no CSV de anúncios: faltam ${missing.join(", ")}.`);
  }

  const items: AdRow[] = [];
  for (const row of rows.slice(headerIdx + 1)) {
    if (!/^\d+$/.test((row[0] ?? "").trim())) continue;
    const text = (name: string) => {
      const i = cols.get(name);
      const v = i == null ? "" : (row[i] ?? "").trim();
      return v === "" || v === "-" ? null : v;
    };
    const num = (name: string) => {
      const i = cols.get(name);
      return i == null ? null : parseEnNumber(row[i]);
    };
    items.push({
      position: intOrNull(parseEnNumber(row[0])),
      ad_name: text("Nome do Anúncio"),
      status: text("Status"),
      ad_type: text("Tipos de Anúncios"),
      product_id: text("ID do produto"),
      bidding_method: text("Método de Lance"),
      impressions: intOrNull(num("Impressões")),
      clicks: intOrNull(num("Cliques")),
      ctr: num("CTR"),
      conversions: intOrNull(num("Conversões")),
      direct_conversions: intOrNull(num("Conversões Diretas")),
      items_sold: intOrNull(num("Itens Vendidos")),
      gmv: num("GMV"),
      direct_revenue: num("Receita direta"),
      spend: num("Despesas"),
      roas: num("ROAS"),
      acos: num("ACOS"),
    });
  }
  if (items.length === 0) throw new ShopeeParseError("O relatório de anúncios não tem nenhum anúncio.");

  return {
    kind: "ads",
    username: meta("Nome de Usuário")?.toLowerCase() ?? null,
    shop_name: meta("Nome da loja"),
    shop_id: meta("ID da Loja"),
    period_start: period.start,
    period_end: period.end,
    items,
  };
}

// ---------------------------------------------------------------------------

export function parseShopeeFile(fileName: string, bytes: Uint8Array): ParsedShopeeFile {
  const kind = detectKindFromName(fileName);
  if (kind === "shop_stats") return parseShopStats(bytes, fileName);
  if (kind === "ads") return parseAdsCsv(bytes);
  throw new ShopeeParseError(
    "Tipo de arquivo não reconhecido. Esperado: o Excel \"shop-stats\" ou o CSV de anúncios do Seller Center.",
  );
}
