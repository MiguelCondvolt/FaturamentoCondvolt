const fs = require('node:fs');
const { once } = require('node:events');
const { finished } = require('node:stream/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { detectColumns, enrichRow } = require('./excel-data');

function scalar(value) {
  if (value == null) return '';
  if (typeof value !== 'object' || value instanceof Date) return value;
  if ('result' in value) return scalar(value.result);
  if (value.richText) return value.richText.map(item => item.text).join('');
  if (value.error) throw new Error('A planilha contém uma célula com erro: ' + value.error);
  if ('text' in value) return value.text;
  return '';
}

function headerNames(values) {
  const used = new Set();
  return values.map((value, index) => {
    const base = String(value || `__EMPTY_${index}`);
    let name = base;
    let counter = 1;
    while (used.has(name)) name = `${base}_${counter++}`;
    used.add(name);
    return name;
  });
}

async function* excelRows(filename, extension) {
  if (extension === '.xls') {
    const XLSX = require('xlsx');
    const book = XLSX.readFile(filename, { cellDates: true, sheets: 0 });
    const sheet = book.Sheets[book.SheetNames[0]];
    const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
    for (let r = range.s.r; r <= range.e.r; r++) {
      const values = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        values.push(sheet[XLSX.utils.encode_cell({ r, c })]?.v ?? '');
      }
      if (values.some(value => value !== '')) yield { values, lineNumber: r + 1, sheetName: book.SheetNames[0] };
    }
    return;
  }
  const ExcelJS = require('exceljs');
  const book = new ExcelJS.stream.xlsx.WorkbookReader(filename, {
    entries: 'ignore', sharedStrings: 'cache', styles: 'ignore',
    hyperlinks: 'ignore', worksheets: 'emit'
  });
  let firstSheet = true;
  for await (const sheet of book) {
    for await (const row of sheet) {
      if (!firstSheet) continue;
      const values = Array.from({ length: Math.max(0, row.values.length - 1) }, (_, i) => scalar(row.getCell(i + 1).value));
      if (values.some(value => value !== '')) yield { values, lineNumber: row.number, sheetName: sheet.name };
    }
    firstSheet = false;
  }
}

async function parseFile(filename, directory, extension, originalName) {
  const output = fs.createWriteStream(path.join(directory, 'rows.ndjson'));
  let outputError;
  output.on('error', error => { outputError = error; });
  let headers;
  let columns;
  let sheetName;
  let total = 0;
  const months = new Map();
  let invalid = 0;
  const invalidExamples = [];
  const metadata = () => ({ arquivo: originalName, aba: sheetName, headers, colunas: columns, totalLinhas: total, totalAnalise: total });
  try {
    for await (const item of excelRows(filename, extension)) {
      if (outputError) throw outputError;
      if (!headers) {
        headers = headerNames(item.values);
        columns = detectColumns(headers);
        sheetName = item.sheetName;
        if (!columns.faturamento) throw new Error('Não encontrei a coluna de faturamento na primeira aba do Excel.');
        continue;
      }
      const original = Object.fromEntries(headers.map((header, i) => [header, item.values[i] ?? '']));
      const row = enrichRow(original, columns, headers, item.lineNumber);
      const period = row.__data?.slice(0, 7);
      const date = new Date(row.__data || '');
      const valid = /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(row.__data) &&
        Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === row.__data;
      if (!valid) {
        invalid++;
        if (invalidExamples.length < 8) invalidExamples.push(item.lineNumber);
      } else {
        if (!months.has(period)) months.set(period, { periodo: period, count: 0 });
        months.get(period).count++;
      }
      if (!output.write(JSON.stringify(row) + '\n')) await once(output, 'drain');
      total++;
      if (total % 1000 === 0) process.send?.({ progress: total });
    }
    if (!total) throw new Error('A primeira aba do Excel não possui dados.');
    output.end();
    await finished(output);
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
    const meta = {
      ...metadata(), hash: hash.digest('hex'), invalidDates: invalid, invalidExamples,
      months: [...months.values()].sort((a, b) => a.periodo.localeCompare(b.periodo))
    };
    await fs.promises.writeFile(path.join(directory, 'meta.json'), JSON.stringify(meta));
    return { total, peakMemoryMiB: Math.round(process.resourceUsage().maxRSS / 1024), months: meta.months };
  } catch (error) {
    output.destroy();
    throw error;
  }
}

if (require.main === module) {
  const memoryTimer = setInterval(() => process.send?.({ memoryMiB: Math.round(process.memoryUsage().rss / 1048576) }), 100);
  memoryTimer.unref();
  const [filename, directory, extension, originalName] = process.argv.slice(2);
  parseFile(filename, directory, extension, originalName).then(result => {
    process.send?.({ done: true, ...result });
    if (!process.send) console.log(JSON.stringify(result));
    clearInterval(memoryTimer);
    process.disconnect?.();
  }).catch(error => {
    process.send?.({ error: error.message });
    if (!process.send) console.error(error.message);
    process.exitCode = 1;
    clearInterval(memoryTimer);
    process.disconnect?.();
  });
}

module.exports = { parseFile };
