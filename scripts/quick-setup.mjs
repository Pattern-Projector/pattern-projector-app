// Run before each eval of a quick check: the evals read "corpus/…" from where they're run, so they're moved to a folder whose
// corpus/ has only the quick set. See quick-set.mjs.
process.chdir(process.env.CORPUS_VIEW);
