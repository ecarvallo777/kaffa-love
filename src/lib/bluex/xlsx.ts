import "server-only";
import zlib from "node:zlib";

/*
 * Rellena celdas de una planilla .xlsx existente sin pasar por una librería: se reemplaza solo el XML de
 * la hoja y el resto del archivo (validaciones, listas ocultas, protección) queda idéntico, que es lo que
 * exige la carga masiva de Blue Express. Un .xlsx es un zip; aquí se lee y se vuelve a escribir.
 */

type Entry = { name: string; data: Buffer };

function readZip(buf: Buffer): Entry[] {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("La plantilla no es un archivo .xlsx válido.");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: Entry[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Plantilla dañada (directorio del zip).");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compSize);
    out.push({ name, data: method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function writeZip(entries: Entry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const comp = zlib.deflateRawSync(e.data);
    const crc = zlib.crc32(e.data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // nombres en UTF-8
    head.writeUInt16LE(8, 8); // deflate
    head.writeUInt32LE(0x00210000, 10); // fecha fija (1980-01-01)
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(comp.length, 18);
    head.writeUInt32LE(e.data.length, 22);
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(0, 28);
    locals.push(head, name, comp);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(0x00210000, 12);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(e.data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    centrals.push(cen, name);
    offset += 30 + name.length + comp.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Caracteres de control que XML no admite
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

export type CellValue = string | number | null | undefined;

/**
 * Escribe valores en celdas que ya existen en la hoja (con su estilo), p. ej. { C6: "Ana", O6: 25000 }.
 * Los textos van como texto en línea; los números, como número.
 */
export function fillXlsx(template: Buffer, sheetPath: string, cells: Record<string, CellValue>): Buffer {
  const entries = readZip(template);
  const sheet = entries.find((e) => e.name === sheetPath);
  if (!sheet) throw new Error(`La plantilla no tiene la hoja ${sheetPath}.`);
  let xml = sheet.data.toString("utf8");
  for (const [ref, value] of Object.entries(cells)) {
    if (value === null || value === undefined || value === "") continue;
    const re = new RegExp(`<c r="${ref}"((?: s="\\d+")?)\\s*/>`);
    const m = re.exec(xml);
    if (!m) throw new Error(`La plantilla no tiene la celda ${ref}.`);
    const style = m[1];
    const cell =
      typeof value === "number"
        ? `<c r="${ref}"${style}><v>${value}</v></c>`
        : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
    xml = xml.slice(0, m.index) + cell + xml.slice(m.index + m[0].length);
  }
  sheet.data = Buffer.from(xml, "utf8");
  return writeZip(entries);
}
