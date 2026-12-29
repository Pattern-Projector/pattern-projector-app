/** What the corpus evals counted, written down for `npm run corpus-check` to compare with the saved baseline. */
import fs from "node:fs";

/** What an eval counted in one pattern, each by what it is in words, sorted by which way is better. */
interface Counts {
  /** Fewer than before is worse. */
  more?: Record<string, number>;
  /** More than before is worse. */
  less?: Record<string, number>;
  /** Either way could be worse: any change is worth a look. */
  same?: Record<string, number>;
}

/** Writes down what an eval counted in one pattern. Does nothing unless `npm run corpus-check` is what's running it. */
export function recordCounts(evalName: string, file: string, counts: Counts): void {
  const folder = process.env.CORPUS_COUNTS;
  if (!folder) return;
  // Evals run side by side, so each process has its own file.
  fs.appendFileSync(`${folder}/${process.pid}.jsonl`, `${JSON.stringify({ evalName, file, counts })}\n`);
}
