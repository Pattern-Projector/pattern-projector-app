// Compares what the corpus evals counted with the saved baseline, for corpus-check.mjs.

/** Counts that move without anything being wrong, so they're neither compared nor saved. */
const NOT_COUNTED = {
  // Each note is counted only in the first pattern that has it, so adding or leaving out a pattern moves others' counts.
  "review-notes": ["cutting notes to ask about"],
};
const isCounted = (name) => (count) => !NOT_COUNTED[name]?.includes(count);

/**
 * The baseline is { [eval]: { [file]: { [count]: number } | null } }: null for a pattern the eval didn't finish.
 * `results` is the same for this run, but each count is { n, better: "more" | "less" | "same" }.
 * Only the evals in `results` are compared. `inCorpus` says whether a pattern is still in the corpus.
 */
export function compareCounts(baseline, results, inCorpus) {
  const worse = [];
  const better = [];
  const notes = [];
  for (const [name, files] of Object.entries(results)) {
    const saved = baseline[name] ?? {};
    const added = [];
    for (const file of [...new Set([...Object.keys(saved), ...Object.keys(files)])].sort()) {
      const where = `${name}: ${file}`;
      if (!inCorpus(file)) {
        notes.push(`${where}: no longer in the corpus`);
        continue;
      }
      if (!(file in saved)) {
        added.push(file);
        continue;
      }
      const [was, now] = [saved[file], files[file] ?? null];
      if (now === null) {
        if (was !== null) worse.push(`${where}: didn't finish`);
        continue;
      }
      if (was === null) {
        better.push(`${where}: finishes now`);
        continue;
      }
      for (const count of [...new Set([...Object.keys(was), ...Object.keys(now)])].filter(isCounted(name))) {
        if (!(count in was) || !(count in now)) {
          notes.push(`${where}: "${count}" is only in ${count in was ? "the baseline" : "this run"}`);
          continue;
        }
        const { n, better: way } = now[count];
        if (n === was[count]) continue;
        const improved = way !== "same" && n > was[count] === (way === "more");
        (improved ? better : worse).push(`${where}: ${count} went from ${was[count]} to ${n}`);
      }
    }
    if (added.length > 0) {
      const shown = added.slice(0, 3).join(", ");
      notes.push(`${name}: not in the baseline yet: ${shown}${added.length > 3 ? ` and ${added.length - 3} more` : ""}`);
    }
  }
  return { worse, better, notes };
}

/** The baseline with these results in place of what it had for the evals that ran. */
export function updatedBaseline(baseline, results) {
  const next = { ...baseline };
  for (const [name, files] of Object.entries(results)) {
    next[name] = Object.fromEntries(
      Object.keys(files).sort().map((file) => [
        file,
        files[file] && Object.fromEntries(Object.entries(files[file]).filter(([count]) => isCounted(name)(count)).map(([count, { n }]) => [count, n])),
      ]),
    );
  }
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The baseline as text, with a line for each pattern so a change to it is easy to read. */
export function baselineText(baseline) {
  const evals = Object.entries(baseline).map(([name, files]) => {
    const lines = Object.entries(files).map(([file, counts]) => `    ${JSON.stringify(file)}: ${JSON.stringify(counts)}`);
    return `  ${JSON.stringify(name)}: {\n${lines.join(",\n")}\n  }`;
  });
  return `{\n${evals.join(",\n")}\n}\n`;
}
