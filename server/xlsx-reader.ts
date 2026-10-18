import { strFromU8, unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";

/**
 * A small, forgiving .xlsx reader: cell text only. Written because spreadsheet generators
 * differ (BOMs, namespace prefixes, absolute part paths, inline strings) and the general
 * libraries reject some of the files people actually export.
 */

export interface Sheet {
  name: string;
  rows: string[][];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: false,
  isArray: (name) => ["sheet", "Relationship", "si", "r", "row", "c"].includes(name),
});

type Node = Record<string, unknown>;

function xml(files: Record<string, Uint8Array>, path: string): Node | null {
  const data = files[path.replace(/^\//, "")];
  return data ? (parser.parse(strFromU8(data).replace(/^﻿/, "")) as Node) : null;
}

/** Text of a <t>, <is> or <si> node, joining rich-text runs. */
function text(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  const n = node as Node;
  if ("#text" in n) return String(n["#text"]);
  if ("t" in n) return text(n.t);
  if (Array.isArray(n.r)) return n.r.map((run) => text((run as Node).t)).join("");
  return "";
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function resolvePart(target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  return `xl/${target}`.replace(/[^/]+\/\.\.\//g, "");
}

export function readWorkbook(buffer: Uint8Array): Sheet[] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(buffer);
  } catch {
    throw new Error("הקובץ אינו קובץ Excel ‏(.xlsx) תקין.");
  }

  const workbook = xml(files, "xl/workbook.xml")?.workbook as Node | undefined;
  if (!workbook) throw new Error("הקובץ אינו קובץ Excel ‏(.xlsx) תקין.");

  const rels = new Map<string, string>();
  const relRoot = xml(files, "xl/_rels/workbook.xml.rels")?.Relationships as Node | undefined;
  for (const rel of (relRoot?.Relationship as Node[] | undefined) ?? []) {
    rels.set(String(rel["@Id"]), resolvePart(String(rel["@Target"])));
  }

  const sst = xml(files, "xl/sharedStrings.xml")?.sst as Node | undefined;
  const shared = ((sst?.si as unknown[] | undefined) ?? []).map(text);

  const sheetNodes = ((workbook.sheets as Node | undefined)?.sheet as Node[] | undefined) ?? [];
  return sheetNodes.map((s, i) => {
    const path = rels.get(String(s["@id"])) ?? `xl/worksheets/sheet${i + 1}.xml`;
    const data = (xml(files, path)?.worksheet as Node | undefined)?.sheetData as Node | undefined;
    const rows: string[][] = [];
    for (const row of (data?.row as Node[] | undefined) ?? []) {
      const out: string[] = [];
      for (const c of (row.c as Node[] | undefined) ?? []) {
        const type = c["@t"];
        let value: string;
        if (type === "s") value = shared[Number(text(c.v))] ?? "";
        else if (type === "inlineStr") value = text(c.is);
        else value = text(c.v);
        const col = c["@r"] ? columnIndex(String(c["@r"])) : out.length;
        out[col] = value.trim();
      }
      if (out.some(Boolean)) rows.push(Array.from(out, (v) => v ?? ""));
    }
    return { name: String(s["@name"] ?? `Sheet${i + 1}`), rows };
  });
}
