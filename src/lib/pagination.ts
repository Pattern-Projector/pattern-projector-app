/**
 * Expands a range string (e.g. "1-3,0") into a flat array of page strings (e.g. ["1","2","3","0"])
 * Handles ">" character which fills the rest of the column/row with blanks ("0")
 */
export const getFlatRangeArray = (range: string, total: number, cols: number): string[] => {
  const commaParts = (range || `1-${total}`).split(",");
  const result: string[] = [];
  commaParts.forEach(commaPart => {
    const parts = commaPart.split(/([>])/).map(p => p.trim()).filter(Boolean);
    parts.forEach(p => {
      if (p === ">") {
        const fillCount = cols - (result.length % cols);
        for (let i = 0; i < fillCount; i++) result.push("0");
      } else if (p.includes("-")) {
        const [s, e] = p.split("-");
        const start = parseInt(s) || 1, end = e === "" ? total : parseInt(e) || total;
        for (let i = start; i <= end; i++) result.push(i.toString());
      } else if (p !== "") {
        result.push(p);
      }
    });
  });
  return result;
};

/**
 * Compresses a flat array of page strings back into range format (e.g. ["1","2","3"] -> "1-3")
 * Treats blank pages ("0") or non-numeric entries as sequence breaks.
 */
export const compressRangeArray = (flat: string[]): string => {
  if (flat.length === 0) return "";
  const result: string[] = [];
  let i = 0;
  while (i < flat.length) {
    const val = flat[i];
    const num = parseInt(val);

    // Treat blank pages (0) or non-numeric entries as sequence breaks
    if (val === "0" || isNaN(num)) {
      result.push(val);
      i++;
      continue;
    }

    let start = num;
    let last = num;
    let j = i + 1;
    while (j < flat.length) {
      const nextVal = flat[j];
      const nextNum = parseInt(nextVal);
      if (!isNaN(nextNum) && nextVal !== "0" && nextNum === last + 1) {
        last = nextNum;
        j++;
      } else { break; }
    }
    result.push(start === last ? start.toString() : `${start}-${last}`);
    i = j;
  }
  return result.join(",");
};


/** Parses range strings like "1-3,0,5" into 0-based indices. -1 represents a blank page. */
export function getPageNumbers(range: string, total: number, cols: number = 1): number[] {
  if (!range || range.trim() === "" || range === "1-") {
    return Array.from({ length: total }, (_, i) => i);
  }
  const result: number[] = [];
  const commaParts = range.split(",");
  for (const commaPart of commaParts) {
    const parts = commaPart.split(/([>])/).map((p: string) => p.trim()).filter(Boolean);
    
    for (const part of parts) {
      if (part === ">") {
        const fillCount = cols - (result.length % cols);
        for (let i = 0; i < fillCount; i++) result.push(-1);
      } else if (part.includes("-")) {
        const [startStr, endStr] = part.split("-");
        const start = parseInt(startStr) || 1, end = endStr === "" ? total : parseInt(endStr) || total;
        for (let i = start; i <= end; i++) {
          if (i > 0 && i <= total) result.push(i - 1);
          else if (i === 0) result.push(-1);
        }
      } else {
        const val = parseInt(part);
        if (val === 0) result.push(-1);
        else if (val > 0 && val <= total) result.push(val - 1);
      }
    }
  }
  return result;
}

/** The pages (counting from 1) that a range leaves out. */
export function getHiddenPages(range: string, total: number, cols: number = 1): number[] {
  const used = new Set(getPageNumbers(range, total, cols).filter((i) => i >= 0));
  const hidden: number[] = [];
  for (let i = 0; i < total; i++) if (!used.has(i)) hidden.push(i + 1);
  return hidden;
}

/** The range with a page put back, ahead of the first later page so the order stays natural. */
export function addPageToRange(range: string, total: number, cols: number, page: number): string {
  const flat = getFlatRangeArray(range, total, cols);
  const at = flat.findIndex((v) => {
    const n = parseInt(v);
    return !isNaN(n) && n > page;
  });
  flat.splice(at === -1 ? flat.length : at, 0, String(page));
  return compressRangeArray(flat);
}
