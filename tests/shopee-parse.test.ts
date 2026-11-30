import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import {
  ShopeeParseError,
  brDateToIso,
  detectKindFromName,
  parseAdsCsv,
  parseCsv,
  parseEnNumber,
  parsePeriod,
  parsePtNumber,
  parseShopStats,
  parseShopeeFile,
  usernameFromFileName,
} from "../src/lib/shopee-parse";

// ---------------------------------------------------------------------------
// Monta um .xlsx mínimo (mesma estrutura do Seller Center: textos compartilhados).
// Dados inventados — nada de cliente real no repositório.
// ---------------------------------------------------------------------------
function colName(i: number): string {
  let s = "";
  let n = i + 1;
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function buildXlsx(sheets: { name: string; rows: string[][] }[]): Uint8Array {
  const shared: string[] = [];
  const idx = (s: string) => {
    let i = shared.indexOf(s);
    if (i < 0) {
      shared.push(s);
      i = shared.length - 1;
    }
    return i;
  };
  const files: Record<string, Uint8Array> = {};
  sheets.forEach((sh, n) => {
    const rowsXml = sh.rows
      .map(
        (r, ri) =>
          `<row r="${ri + 1}">` +
          r.map((c, ci) => (c === "" ? "" : `<c r="${colName(ci)}${ri + 1}" t="s"><v>${idx(c)}</v></c>`)).join("") +
          `</row>`,
      )
      .join("");
    files[`xl/worksheets/sheet${n + 1}.xml`] = strToU8(
      `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    );
  });
  files["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
      sheets.map((s, n) => `<sheet name="${esc(s.name)}" sheetId="${n + 1}" r:id="rId${n + 1}"/>`).join("") +
      `</sheets></workbook>`,
  );
  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheets
        .map((_, n) => `<Relationship Id="rId${n + 1}" Type="x" Target="worksheets/sheet${n + 1}.xml"/>`)
        .join("") +
      `</Relationships>`,
  );
  files["xl/sharedStrings.xml"] = strToU8(
    `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      shared.map((s) => `<si><t>${esc(s)}</t></si>`).join("") +
      `</sst>`,
  );
  return zipSync(files);
}

const DAILY_HEAD = [
  "Data", "Vendas (BRL)", "Vendas Sem os Descontos da Shopee", "Pedidos", "Vendas por Pedido",
  "Cliques Por Produto", "Visitantes", "Taxa de Conversão de Pedidos", "Pedidos Cancelados",
  "Vendas Canceladas", "Pedidos Devolvidos / Reembolsados", "Vendas Devolvidas / Reembolsadas",
  "# de compradores", "# de novos compradores",
];
const dailySheet = (name: string, total: string[], days: string[][]) => ({
  name,
  rows: [DAILY_HEAD, total, [], DAILY_HEAD, ...days],
});
const SUMMARY_HEAD = [
  "Data", "Tipo de Pedido", "Vendas (BRL)", "Vendas pelos Cards dos Produtos", "Vendas pelas Lives",
  "Vendas pelos Vídeos", "Vendas pelo Afiliado", "Vendas pelos Anúncios",
];
const PRODUCT_HEAD = [
  "ID do Item", "Produto", "Status Atual do Item", "Taxa de Vendas", "Vendas (BRL)",
  "Impressões de Produto", "Cliques Por Produto", "Pedidos", "Unidades", "CTR",
  "Taxa de Conversão de Pedidos", "Vendas por Pedido", "Compradores",
];

function sampleXlsx(): Uint8Array {
  return buildXlsx([
    dailySheet(
      "Pedido Feito",
      ["01/10/2026-02/10/2026", "3.000,50", "2.900,00", "100", "30,01", "500", "900", "11,11%", "10", "300,00", "2", "60,00", "90", "80"],
      [
        ["01/10/2026", "1.000,25", "950,00", "40", "25,01", "200", "400", "10,00%", "4", "100,00", "1", "30,00", "35", "30"],
        ["02/10/2026", "2.000,25", "1.950,00", "60", "33,34", "300", "500", "12,00%", "6", "200,00", "1", "30,00", "55", "50"],
      ],
    ),
    dailySheet(
      "Produto Pago",
      ["01/10/2026-02/10/2026", "2.500,00", "2.400,00", "90", "27,78", "500", "900", "10,00%", "1", "10,00", "2", "60,00", "85", "75"],
      [
        ["01/10/2026", "900,00", "880,00", "35", "25,71", "200", "400", "8,75%", "0", "0,00", "1", "30,00", "33", "28"],
        ["02/10/2026", "1.600,00", "1.520,00", "55", "29,09", "300", "500", "11,00%", "1", "10,00", "1", "30,00", "52", "47"],
      ],
    ),
    {
      name: "(Pedidos Enviados)Fontes de...",
      rows: [SUMMARY_HEAD, ["01/10/2026-02/10/2026", "Pedido Feito", "3.000,50", "2.500,00", "0,00", "0,00", "500,50", "2.800,00"]],
    },
    {
      name: "(Pedidos Pagos)Fontes de Tr...",
      rows: [SUMMARY_HEAD, ["01/10/2026-02/10/2026", "Produto Pago", "2.500,00", "2.100,00", "0,00", "0,00", "400,00", "2.300,00"]],
    },
    {
      name: "Product Contribution (paid ...",
      rows: [
        SUMMARY_HEAD,
        ["01/10/2026-02/10/2026", "Produto Pago", "2.500,00", "2.100,00", "0,00", "0,00", "400,00", "2.300,00"],
        [],
        ["Card do Produto"],
        PRODUCT_HEAD,
        ["111", "Produto A, versão 2", "Normal", "60,00%", "1.500,00", "10.000", "400", "50,50", "60", "4,00%", "5,00%", "30,00", "48"],
        ["222", "Produto B", "Normal", "40,00%", "1.000,00", "8.000", "300", "30,00", "35", "3,75%", "4,00%", "33,33", "28"],
        [],
        [],
        ["Lives"],
        PRODUCT_HEAD,
        ["111", "Produto A, versão 2", "Normal", "0,00%", "0,00", "0", "0", "0,00", "0", "0,00%", "0,00%", "0,00", "0"],
        [],
        ["Afiliado Shopee"],
        PRODUCT_HEAD,
        ["222", "Produto B", "Normal", "100,00%", "400,00", "100", "10", "9,00", "9", "1,00%", "2,00%", "44,44", "9"],
      ],
    },
  ]);
}

describe("conversores", () => {
  test("número pt-BR do Excel", () => {
    expect(parsePtNumber("932.911,01")).toBe(932911.01);
    expect(parsePtNumber("44,43")).toBe(44.43);
    expect(parsePtNumber("4,31%")).toBe(4.31);
    expect(parsePtNumber("20996")).toBe(20996);
    expect(parsePtNumber("1.797.723")).toBe(1797723);
    expect(parsePtNumber("-")).toBeNull();
    expect(parsePtNumber("")).toBeNull();
    expect(parsePtNumber("abc")).toBeNull();
  });
  test("número do CSV (ponto decimal)", () => {
    expect(parseEnNumber("40046.57")).toBe(40046.57);
    expect(parseEnNumber("2.81%")).toBe(2.81);
    expect(parseEnNumber("-")).toBeNull();
    expect(parseEnNumber("1,5")).toBeNull();
  });
  test("datas e períodos", () => {
    expect(brDateToIso("05/10/2026")).toBe("2026-10-05");
    expect(brDateToIso("31/02/2026")).toBeNull();
    expect(parsePeriod("01/10/2026-31/10/2026")).toEqual({ start: "2026-10-01", end: "2026-10-31" });
    expect(parsePeriod("01/10/2026 - 31/10/2026")).toEqual({ start: "2026-10-01", end: "2026-10-31" });
    expect(parsePeriod("lixo")).toBeNull();
  });
  test("nome do arquivo", () => {
    expect(detectKindFromName("vemvem_market.shopee-shop-stats.20261001-20261031.xlsx")).toBe("shop_stats");
    expect(detectKindFromName("vemvem_market.shopee-shop-stats.20261001-20261031 (1).xlsx")).toBe("shop_stats");
    expect(detectKindFromName("Shopee-Anúncio-Relatório-01_10_2026-31_10_2026.csv")).toBe("ads");
    expect(detectKindFromName("foto.png")).toBeNull();
    expect(usernameFromFileName("VemVem_Market.shopee-shop-stats.20261001-20261031.xlsx")).toBe("vemvem_market");
  });
  test("CSV com aspas, vírgula e aspas duplas", () => {
    expect(parseCsv('a,"b, c","d ""e"""\n1,2,3')).toEqual([["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
  });
});

describe("parseShopStats (Excel sintético)", () => {
  const r = parseShopStats(sampleXlsx(), "loja_teste.shopee-shop-stats.20261001-20261002.xlsx");

  test("usuário e período", () => {
    expect(r.username).toBe("loja_teste");
    expect(r.period_start).toBe("2026-10-01");
    expect(r.period_end).toBe("2026-10-02");
  });
  test("vendas por dia nas duas visões, sem a linha de total", () => {
    expect(r.daily.length).toBe(4);
    const placed = r.daily.filter((d) => d.basis === "placed");
    const paid = r.daily.filter((d) => d.basis === "paid");
    expect(placed.map((d) => d.metric_date)).toEqual(["2026-10-01", "2026-10-02"]);
    expect(placed.reduce((a, d) => a + (d.sales ?? 0), 0)).toBe(3000.5);
    expect(paid.reduce((a, d) => a + (d.sales ?? 0), 0)).toBe(2500);
    expect(paid[0]).toMatchObject({ orders: 35, visitors: 400, conversion_rate: 8.75, buyers: 33 });
  });
  test("origem das vendas (pago e feito)", () => {
    const paid = r.summaries.find((s) => s.basis === "paid")!;
    expect(paid.sales).toBe(2500);
    expect(paid.sales_ads).toBe(2300);
    expect(paid.sales_affiliate).toBe(400);
    expect(r.summaries.find((s) => s.basis === "placed")!.sales_ads).toBe(2800);
  });
  test("produtos com vírgula no nome e pedidos decimais", () => {
    expect(r.products[0]).toMatchObject({ basis: "paid", source: "card", rank: 1, item_id: "111", product_name: "Produto A, versão 2", sales: 1500, orders: 50.5, units: 60 });
  });
  test("um ranking por origem: o mesmo produto pode aparecer em mais de uma, sem repetir a chave", () => {
    expect(r.products.length).toBe(4);
    expect(r.products.map((p) => `${p.source}:${p.item_id}`)).toEqual(["card:111", "card:222", "live:111", "affiliate:222"]);
    expect(r.products.find((p) => p.source === "card" && p.item_id === "222")!.rank).toBe(2);
    const chaves = r.products.map((p) => `${p.basis}|${p.source}|${p.item_id}`);
    expect(new Set(chaves).size).toBe(chaves.length);
  });
  test("arquivo sem as abas esperadas é recusado com mensagem clara", () => {
    const vazio = buildXlsx([{ name: "Outra aba", rows: [["x"]] }]);
    expect(() => parseShopStats(vazio)).toThrow(ShopeeParseError);
  });
  test("coluna obrigatória faltando é recusada", () => {
    const quebrado = buildXlsx([
      { name: "Pedido Feito", rows: [["Data", "Vendas (BRL)"], ["01/10/2026", "10,00"]] },
    ]);
    expect(() => parseShopStats(quebrado)).toThrow(/faltam/);
  });
  test("arquivo que não é Excel", () => {
    expect(() => parseShopStats(strToU8("isto não é zip"))).toThrow(/Excel/);
  });
});

const ADS_HEAD =
  "#,Nome do Anúncio,Status,Tipos de Anúncios,ID do produto,Criativo,Método de Lance,Posicionamento,Palavra-chave/Localização,Tipo de combinação,Data de Início,Data de Encerramento,Impressões,Cliques,CTR,Conversões,Conversões Diretas,Taxa de Conversão,Taxa de Conversão Direta,Custo por Conversão,Custo por Conversão Direta,Itens Vendidos,Itens Vendidos Diretos,GMV,Receita direta,Despesas,ROAS,ROAS Direto,ACOS,ACOS Direto";
const adsCsv = (rows: string[]) =>
  [
    "Relatório de Todos os Anúncios CPC - Shopee Brasil",
    "Nome de Usuário,loja_teste",
    "Nome da loja,LOJA.TESTE",
    "ID da Loja,123456",
    "Data de Criação do Relatório,30/11/2026 17:54",
    "Período,01/10/2026 - 31/10/2026",
    "",
    ADS_HEAD,
    ...rows,
    "",
  ].join("\n");
const AD1 = '1,GMV Max da Loja,Em Andamento,,-,-,Lance automático,Todos,-,-,08/11/2026 00:00:00,Ilimitado,1000,100,10.00%,10,9,10.00%,9.00%,2.00,2.22,12,11,500.50,450.00,50.25,9.96,9.00,10.04%,11.17%';
const AD2 = '2,"Kit, com vírgula",Encerrado,Anúncio Automático,999,-,Meta de ROAS,Todos,-,-,01/01/2026 00:00:00,Ilimitado,10,1,10.00%,0,0,0.00%,0.00%,0.00,0.00,0,0,0.00,0.00,5.00,0.00,0.00,0.00%,0.00%';

describe("parseAdsCsv", () => {
  const bytes = strToU8(adsCsv([AD1, AD2]));
  const r = parseAdsCsv(bytes);
  test("loja e período vêm do cabeçalho", () => {
    expect(r).toMatchObject({ username: "loja_teste", shop_name: "LOJA.TESTE", shop_id: "123456", period_start: "2026-10-01", period_end: "2026-10-31" });
  });
  test("um registro por anúncio, com totais corretos", () => {
    expect(r.items.length).toBe(2);
    expect(r.items.reduce((a, i) => a + (i.spend ?? 0), 0)).toBeCloseTo(55.25, 2);
    expect(r.items[0]).toMatchObject({ ad_name: "GMV Max da Loja", gmv: 500.5, spend: 50.25, roas: 9.96, impressions: 1000, product_id: null });
    expect(r.items[1]).toMatchObject({ ad_name: "Kit, com vírgula", product_id: "999", status: "Encerrado" });
  });
  test("aceita BOM no começo", () => {
    expect(parseAdsCsv(strToU8("﻿" + adsCsv([AD1]))).items.length).toBe(1);
  });
  test("CSV de outro assunto é recusado", () => {
    expect(() => parseAdsCsv(strToU8("a,b\n1,2"))).toThrow(ShopeeParseError);
  });
  test("coluna obrigatória faltando é recusada", () => {
    const sem = adsCsv([AD1]).replace(",Despesas", ",Gasto");
    expect(() => parseAdsCsv(strToU8(sem))).toThrow(/faltam/);
  });
});

describe("parseShopeeFile (decide pelo nome)", () => {
  test("encaminha para o leitor certo e recusa o resto", () => {
    expect(parseShopeeFile("x.shopee-shop-stats.20261001-20261002.xlsx", sampleXlsx()).kind).toBe("shop_stats");
    expect(parseShopeeFile("Relatório.csv", strToU8(adsCsv([AD1]))).kind).toBe("ads");
    expect(() => parseShopeeFile("foto.png", new Uint8Array())).toThrow(/não reconhecido/);
  });
});

import { checkShopMatchesAccount, resolveAccountByFolder } from "../src/lib/shopee-import.server";

const acc = (id: string, name: string, user: string | null = null, shop: string | null = null) => ({
  id, account_name: name, shopee_username: user, shopee_shop_id: shop,
});
const clientes = [
  { id: "c1", name: "YIMARKET", accounts: [acc("a1", "YIMARKET")] },
  { id: "c2", name: "COZZI CASA", accounts: [acc("a2", "COZZI CASA")] },
  { id: "c3", name: "Dois Nomes", accounts: [acc("a3", "Loja A"), acc("a4", "Loja B")] },
  { id: "c4", name: "Sem Conta", accounts: [] },
  { id: "c5", name: "Repetido", accounts: [acc("a5", "Repetido")] },
  { id: "c6", name: "REPETIDO", accounts: [acc("a6", "REPETIDO")] },
];

describe("resolveAccountByFolder (pasta = nome do cliente)", () => {
  test("acha ignorando maiúsculas, acento e espaços extras", () => {
    const r = resolveAccountByFolder("  yimarket ", clientes);
    expect(r.ok && r.account.id).toBe("a1");
    expect(resolveAccountByFolder("cozzi   casa", clientes).ok).toBe(true);
  });
  test("pasta que não é cliente é recusada, sem adivinhar", () => {
    const r = resolveAccountByFolder("YIMARKET 2", clientes);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toContain("não corresponde");
  });
  test("cliente sem conta, com várias contas ou duplicado é recusado", () => {
    expect(resolveAccountByFolder("Sem Conta", clientes).ok).toBe(false);
    expect(resolveAccountByFolder("Dois Nomes", clientes).ok).toBe(false);
    expect(resolveAccountByFolder("Repetido", clientes).ok).toBe(false);
  });
  test("pasta vazia é recusada", () => {
    expect(resolveAccountByFolder("", clientes).ok).toBe(false);
  });
});

describe("checkShopMatchesAccount (planilha na pasta certa?)", () => {
  test("primeira importação vincula usuário e ID da loja", () => {
    const r = checkShopMatchesAccount({ username: "Loja_X", shop_id: "99" }, acc("a", "A"), "A");
    expect(r).toEqual({ ok: true, bind: { shopee_username: "loja_x", shopee_shop_id: "99" } });
  });
  test("mesma loja de novo: ok e sem novo vínculo", () => {
    const r = checkShopMatchesAccount({ username: "loja_x", shop_id: "99" }, acc("a", "A", "loja_x", "99"), "A");
    expect(r).toEqual({ ok: true, bind: {} });
  });
  test("planilha de outra loja na pasta é recusada", () => {
    const r = checkShopMatchesAccount({ username: "outra_loja" }, acc("a", "A", "loja_x"), "A");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toContain("pasta errada");
  });
  test("ID de loja diferente é recusado", () => {
    expect(checkShopMatchesAccount({ username: "loja_x", shop_id: "11" }, acc("a", "A", "loja_x", "99"), "A").ok).toBe(false);
  });
  test("sem usuário no nome, mas conta já ligada: recusa em vez de arriscar", () => {
    expect(checkShopMatchesAccount({ username: null }, acc("a", "A", "loja_x"), "A").ok).toBe(false);
  });
});
