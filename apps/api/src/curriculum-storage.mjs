const generatedDocumentKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:pdf|docx)$/i;

export function isSafeCurriculumStorageKey(value) {
  return typeof value === 'string' && generatedDocumentKeyPattern.test(value);
}

export function reconstructPdfPageText(items) {
  const positioned = (items ?? [])
    .filter((item) => typeof item.str === 'string' && item.str.length > 0)
    .map((item, index) => ({
      text: item.str,
      x: Number.isFinite(item.transform?.[4]) ? item.transform[4] : null,
      y: Number.isFinite(item.transform?.[5]) ? item.transform[5] : null,
      width: Number.isFinite(item.width) ? item.width : 0,
      index
    }));

  if (!positioned.length) return '';
  if (positioned.some((item) => item.x === null || item.y === null)) {
    return positioned.map((item) => item.text).join(' ').replace(/[ \\t]+/g, ' ').trim();
  }

  positioned.sort((a, b) => b.y - a.y || a.x - b.x || a.index - b.index);
  const lines = [];
  for (const item of positioned) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
    if (!line) {
      line = { y: item.y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }

  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => {
      line.items.sort((a, b) => a.x - b.x || a.index - b.index);
      let output = '';
      let previousRight = null;
      for (const item of line.items) {
        const gap = previousRight === null ? 0 : item.x - previousRight;
        if (output && gap > 24) output += '\\t';
        else if (output && gap > 2.5 && !/\\s$/.test(output)) output += ' ';
        output += item.text;
        previousRight = item.x + item.width;
      }
      return output.trimEnd();
    })
    .filter(Boolean)
    .join('\\n')
    .trim();
}
