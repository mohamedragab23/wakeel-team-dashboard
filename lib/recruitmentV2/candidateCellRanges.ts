/** Build bounded updates so changing activation cannot overwrite unrelated candidate fields. */
export function candidateCellRanges(sheet: string, sheetRow: number, cells: Record<number, string>) {
  if (!Number.isInteger(sheetRow) || sheetRow < 2) throw new Error('Invalid candidate row');
  const quoted = `'${sheet.replace(/'/g, "''")}'`;
  return Object.entries(cells).map(([key, value]) => {
    let col = Number(key);
    if (!Number.isInteger(col) || col < 0 || col >= 58) throw new Error('Invalid candidate column');
    let letters = '';
    for (col += 1; col > 0; col = Math.floor((col - 1) / 26)) letters = String.fromCharCode(65 + (col - 1) % 26) + letters;
    return { range: `${quoted}!${letters}${sheetRow}`, values: [[value]] };
  });
}
