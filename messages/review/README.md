# Translations to check

`machine-translated.json` lists, for each language, the strings that were machine-translated
rather than written by a person. The rest of each language file came from people.

To check a language, compare each listed string in `messages/<lang>.json` with `messages/en.json`,
fix it if needed, and remove its key from the list. Once a language's list is empty, remove the
language.

New strings only need to go in `en.json`: other languages show the English until they're translated.
