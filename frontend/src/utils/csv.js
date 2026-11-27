export function serializeCsv(rows) {
  return rows.map((row) => row.map((value) => {
    let cell = String(value ?? '');
    // Excel and similar tools may evaluate formulas after trimming leading
    // whitespace/control characters from a CSV cell.
    if (/^[=+\-@]/.test(cell.trimStart()) || (cell.length > 0 && cell.charCodeAt(0) < 0x20)) {
      cell = `'${cell}`;
    }
    return '"' + cell.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
}
