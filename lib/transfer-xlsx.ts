// Planilha OOXML mínima: textos como inline strings, valores em células numéricas.
// ZIP sem compressão evita dependências extras no navegador e é suficiente para
// o pequeno conjunto de documentos consolidados de transferência.
type Cell = string | number | null;
const encoder = new TextEncoder();
const xml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

function columnName(index: number): string {
  let value = index + 1;
  let label = "";
  while (value > 0) { value -= 1; label = String.fromCharCode(65 + value % 26) + label; value = Math.floor(value / 26); }
  return label;
}

function sheet(rows: Cell[][]): string {
  const last = `${columnName(Math.max(0, (rows[0]?.length ?? 1) - 1))}${Math.max(rows.length, 1)}`;
  const body = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((cell, column) => {
    if (cell === null || cell === "") return "";
    const ref = `${columnName(column)}${rowIndex + 1}`;
    if (typeof cell === "number" && Number.isFinite(cell)) return `<c r="${ref}"><v>${cell}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${rowIndex === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${xml(String(cell))}</t></is></c>`;
  }).join("")}</row>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData>${body}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
}

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let value = i;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  crcTable[i] = value >>> 0;
}
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function put16(view: DataView, offset: number, value: number) { view.setUint16(offset, value, true); }
function put32(view: DataView, offset: number, value: number) { view.setUint32(offset, value, true); }

function zip(files: Record<string, string>): Uint8Array {
  const entries = Object.entries(files).map(([name, content]) => ({ name: encoder.encode(name), data: encoder.encode(content) }));
  const localLength = entries.reduce((sum, item) => sum + 30 + item.name.length + item.data.length, 0);
  const centralLength = entries.reduce((sum, item) => sum + 46 + item.name.length, 0);
  const output = new Uint8Array(localLength + centralLength + 22);
  const view = new DataView(output.buffer);
  let offset = 0;
  const directory: { name: Uint8Array; size: number; crc: number; start: number }[] = [];
  for (const item of entries) {
    const start = offset;
    const crc = crc32(item.data);
    put32(view, offset, 0x04034b50); put16(view, offset + 4, 20); put16(view, offset + 6, 0); put16(view, offset + 8, 0);
    put32(view, offset + 14, crc); put32(view, offset + 18, item.data.length); put32(view, offset + 22, item.data.length);
    put16(view, offset + 26, item.name.length); put16(view, offset + 28, 0);
    offset += 30; output.set(item.name, offset); offset += item.name.length; output.set(item.data, offset); offset += item.data.length;
    directory.push({ name: item.name, size: item.data.length, crc, start });
  }
  const centralStart = offset;
  for (const item of directory) {
    put32(view, offset, 0x02014b50); put16(view, offset + 4, 20); put16(view, offset + 6, 20); put16(view, offset + 8, 0); put16(view, offset + 10, 0);
    put32(view, offset + 16, item.crc); put32(view, offset + 20, item.size); put32(view, offset + 24, item.size);
    put16(view, offset + 28, item.name.length); put16(view, offset + 30, 0); put16(view, offset + 32, 0);
    put16(view, offset + 34, 0); put16(view, offset + 36, 0); put32(view, offset + 38, 0); put32(view, offset + 42, item.start);
    offset += 46; output.set(item.name, offset); offset += item.name.length;
  }
  put32(view, offset, 0x06054b50); put16(view, offset + 4, 0); put16(view, offset + 6, 0);
  put16(view, offset + 8, directory.length); put16(view, offset + 10, directory.length);
  put32(view, offset + 12, offset - centralStart); put32(view, offset + 16, centralStart); put16(view, offset + 20, 0);
  return output;
}

export function createWorkbook(rows: Cell[][], sheetName: string): Uint8Array {
  if (!rows.length || rows[0].length === 0) throw new Error("Planilha sem colunas.");
  if (!sheetName || sheetName.length > 31 || /[\\/?*\[\]:]/.test(sheetName)) throw new Error("Nome da aba inválido.");
  return zip({
    "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    "_rels/.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    "xl/styles.xml": '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>',
    "xl/worksheets/sheet1.xml": sheet(rows),
  });
}

export function createTransferWorkbook(rows: Cell[][]): Uint8Array {
  return createWorkbook(rows, "Transferências");
}
