/**
 * The words patterns print for how to cut a piece, one table per language: cut, on the fold, the
 * kinds of fabric, and number words. This is read from the pattern, not shown to the person, so
 * it isn't in `messages/`. The note is in the pattern's language, not the app's: a German pattern
 * opened with the app in English still says "2x zuschneiden". Every table is tried on a note.
 *
 * The tables are keyed by the same codes as `messages/` (`fr`, `nb-NO`, `pt-BR`, `zh-Hans`…), and
 * a test fails when a language there has no entry, so adding a translation can't forget these.
 * Machine-translated words go on the same review list as machine-translated strings, keyed like
 * `cutWords.fold`: sewing words translate badly ("fold" isn't always what's printed on a pattern).
 */
import type { FabricKind } from "@/lib/cutting";

export interface CutWords {
  /** "cut", "cut out": the word before how many. */
  cut: string[];
  /** "on fold", "on the fold": a piece cut on the fold. */
  onFold: string[];
  /** Printed beside a straight side to mark the fold ("fold", "place on fold"). */
  foldLabel: string[];
  /** Joins two notes in one ("cut 2 fabric and 2 interfacing"). */
  and: string[];
  /** The kinds of fabric, as printed. */
  fabrics: Record<FabricKind, string[]>;
  /** How many, in words. */
  numbers: Record<string, number>;
  /** After a number, makes it pairs ("cut 1 pair" is 2). */
  pair: string[];
  /**
   * For a language that puts the count before the cut word ("2x zuschneiden", "2 keer knippen"):
   * the words that can stand between ("mal", "keer"). Having this reads the count before the cut word too.
   */
  times: string[];
  /**
   * Whether a word has to stand on its own (not inside another word). True unless the language
   * has no spaces between words (Chinese) or a script `\b` can't see (Tamil): those match the
   * word alone.
   */
  wholeWords: boolean;
}

export type CutWordTable = Record<string, Partial<CutWords>>;

export const CUT_WORDS: CutWordTable = {
  en: {
    cut: ["cut out", "cut"],
    onFold: ["place on fold", "on the fold", "on fold"],
    foldLabel: ["fold"],
    and: ["and"],
    fabrics: {
      main: ["main fabric", "self fabric", "fashion fabric", "outer fabric", "fabric", "self", "main", "shell"],
      contrast: ["contrast fabric", "contrast"],
      lining: ["lining"],
      interfacing: ["fusible interfacing", "interfacing", "fusible", "interface"],
    },
    numbers: { one: 1, two: 2, pair: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 },
    pair: ["pairs", "pair"],
    wholeWords: true,
  },
  // Machine-translated, so all of these are on the review list (messages/review/machine-translated.json).
  // Sewing words translate badly: check them against a pattern printed in the language before trusting them.
  fr: {
    cut: ["découper", "coupez", "couper", "coupe"],
    onFold: ["placer sur le pli", "sur le pli", "au pli", "sur pli"],
    foldLabel: ["pliure", "pli"],
    and: ["et"],
    fabrics: {
      main: ["tissu principal", "tissu"],
      contrast: ["contraste"],
      lining: ["doublure"],
      interfacing: ["thermocollant", "entoilage", "vlieseline"],
    },
    numbers: { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8 },
    pair: ["paires", "paire"],
    times: ["fois"],
    wholeWords: true,
  },
  de: {
    cut: ["ausschneiden", "zuschneiden", "zuschnitt", "schneiden"],
    onFold: ["im stoffbruch", "im bruch", "an den bruch"],
    foldLabel: ["stoffbruch", "bruchkante", "bruch"],
    fabrics: {
      main: ["oberstoff", "hauptstoff", "stoff"],
      contrast: ["kontraststoff", "kontrast"],
      lining: ["futterstoff", "futter"],
      interfacing: ["bügeleinlage", "vlieseline", "einlage", "vlies"],
    },
    numbers: { einmal: 1, zweimal: 2, dreimal: 3, viermal: 4, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6 },
    pair: ["paare", "paar"],
    times: ["mal"],
    // Words run together ("Stoffbruch", "Oberstoff"), so they're matched inside others.
    wholeWords: false,
  },
  es: {
    cut: ["cortar", "cortes", "corte"],
    onFold: ["colocar sobre el doblez", "sobre el doblez", "en el doblez", "en doblez", "al doblez", "sobre doblez"],
    foldLabel: ["doblez", "pliegue"],
    and: ["y"],
    fabrics: {
      main: ["tela principal", "tejido principal", "tela", "tejido"],
      contrast: ["contraste"],
      lining: ["forro"],
      interfacing: ["entretela", "vilene"],
    },
    numbers: { uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8 },
    pair: ["pares", "par"],
    wholeWords: true,
  },
  it: {
    cut: ["ritagliare", "tagliare", "tagliate", "taglio"],
    onFold: ["sulla piega", "alla piega", "su piega", "in piega"],
    foldLabel: ["piega"],
    and: ["e"],
    fabrics: {
      main: ["tessuto principale", "tessuto"],
      contrast: ["contrasto"],
      lining: ["fodera"],
      interfacing: ["termoadesivo", "fliselina", "vilene"],
    },
    numbers: { uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8 },
    pair: ["paia", "paio", "coppie", "coppia"],
    wholeWords: true,
  },
  nl: {
    cut: ["uitknippen", "knippen", "knip", "snij"],
    onFold: ["in de vouw", "op de vouw", "in vouw", "op vouw"],
    foldLabel: ["vouwlijn", "vouw"],
    and: ["en"],
    fabrics: {
      main: ["hoofdstof", "stof"],
      contrast: ["contraststof", "contrast"],
      lining: ["voeringstof", "voering"],
      interfacing: ["vlieseline", "interlining", "versteviging"],
    },
    numbers: { één: 1, een: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8 },
    pair: ["paren", "paar"],
    times: ["keer", "maal"],
    wholeWords: true,
  },
  "pt-BR": {
    cut: ["recortar", "cortar", "cortes", "corte"],
    onFold: ["sobre a dobra", "na dobra", "em dobra", "no dobrado"],
    foldLabel: ["dobra"],
    and: ["e"],
    fabrics: {
      main: ["tecido principal", "tecido"],
      contrast: ["contraste"],
      lining: ["forro"],
      interfacing: ["entretela", "vilene"],
    },
    numbers: { um: 1, uma: 1, dois: 2, duas: 2, três: 3, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8 },
    pair: ["pares", "par"],
    wholeWords: true,
  },
  sv: {
    cut: ["klipp ut", "klippa", "klipp"],
    onFold: ["lägg mot vik", "mot vik", "i vik", "på vik"],
    foldLabel: ["vikkant", "vik"],
    and: ["och"],
    fabrics: {
      main: ["huvudtyg", "yttertyg", "tyg"],
      contrast: ["kontrasttyg", "kontrast"],
      lining: ["foder"],
      interfacing: ["fästväv", "vlieseline", "stabilisator"],
    },
    numbers: { en: 1, ett: 1, två: 2, tre: 3, fyra: 4, fem: 5, sex: 6, sju: 7, åtta: 8 },
    pair: ["par"],
    times: ["gånger", "ggr"],
    wholeWords: true,
  },
  da: {
    cut: ["tilklip", "klip", "skær"],
    onFold: ["i foldekant", "i stofbrud", "i brud", "i fold", "på fold"],
    foldLabel: ["stofbrud", "fold", "brud"],
    and: ["og"],
    fabrics: {
      main: ["hovedstof", "stof"],
      contrast: ["kontraststof", "kontrast"],
      lining: ["foer"],
      interfacing: ["indlæg", "vlieseline", "fliselin"],
    },
    numbers: { en: 1, et: 1, to: 2, tre: 3, fire: 4, fem: 5, seks: 6, syv: 7, otte: 8 },
    pair: ["par"],
    times: ["gange", "gang"],
    wholeWords: true,
  },
  "nb-NO": {
    cut: ["tilklipp", "klipp", "skjær"],
    onFold: ["i bruddkant", "mot brett", "i brett", "på brett"],
    foldLabel: ["bruddkant", "brettekant", "brett"],
    and: ["og"],
    fabrics: {
      main: ["hovedstoff", "stoff"],
      contrast: ["kontraststoff", "kontrast"],
      lining: ["fôr"],
      interfacing: ["innlegg", "vlieseline", "fliselin"],
    },
    numbers: { en: 1, ett: 1, to: 2, tre: 3, fire: 4, fem: 5, seks: 6, syv: 7, åtte: 8 },
    pair: ["par"],
    times: ["ganger", "gang"],
    wholeWords: true,
  },
  fi: {
    cut: ["leikataan", "leikkaa", "leikkaus"],
    onFold: ["taitteeseen", "taitteessa", "taitteelle"],
    foldLabel: ["taite", "taitos"],
    fabrics: {
      main: ["pääkangas", "kangas"],
      contrast: ["kontrastikangas", "kontrasti"],
      lining: ["vuorikangas", "vuori"],
      interfacing: ["tukikangas", "liimakangas", "vlieseline"],
    },
    numbers: { yksi: 1, kaksi: 2, kolme: 3, neljä: 4, viisi: 5, kuusi: 6, seitsemän: 7, kahdeksan: 8 },
    pair: ["paria", "pari"],
    // Words take endings ("kankaasta", "vuoriin"): matched inside others.
    wholeWords: false,
  },
  hu: {
    cut: ["szabd ki", "szabj ki", "szabás", "vágás", "vágj", "szabj"],
    onFold: ["hajtásba", "hajtásban", "hajtásra"],
    foldLabel: ["hajtás"],
    fabrics: {
      main: ["alapanyag", "szövet", "anyag"],
      contrast: ["kontraszt"],
      lining: ["bélésanyag", "bélés"],
      interfacing: ["ragasztóbetét", "vlieseline", "fizelin", "merevítő"],
    },
    numbers: { egy: 1, kettő: 2, két: 2, három: 3, négy: 4, öt: 5, hat: 6, hét: 7, nyolc: 8 },
    pair: ["párat", "pár"],
    // Words take endings: matched inside others.
    wholeWords: false,
  },
  cs: {
    cut: ["nastřihněte", "nastřihnout", "vystřihnout", "zastřihnout", "stříhat", "střihnout"],
    onFold: ["na přehybu", "do přehybu", "v přehybu", "na přeložení", "na záhybu"],
    foldLabel: ["přehyb", "záhyb"],
    and: ["a"],
    fabrics: {
      main: ["hlavní látka", "hlavní látky", "látka", "látky"],
      contrast: ["kontrastní", "kontrast"],
      lining: ["podšívka", "podšívku"],
      interfacing: ["vlizelín", "flizelín", "výztuha"],
    },
    numbers: { jeden: 1, jedna: 1, dva: 2, dvě: 2, tři: 3, čtyři: 4, pět: 5, šest: 6, sedm: 7, osm: 8 },
    pair: ["páry", "pár"],
    wholeWords: true,
  },
  sl: {
    cut: ["zakroji", "razreži", "izreži", "krojiti", "kroji"],
    onFold: ["na pregibu", "v pregibu", "ob pregibu", "na pregib"],
    foldLabel: ["pregib"],
    and: ["in"],
    fabrics: {
      main: ["glavna tkanina", "tkanina"],
      contrast: ["kontrastna", "kontrast"],
      lining: ["podloga", "podlogo"],
      interfacing: ["vlizelin", "fliselin"],
    },
    numbers: { en: 1, ena: 1, dva: 2, dve: 2, trije: 3, tri: 3, štiri: 4, pet: 5, šest: 6, sedem: 7, osem: 8 },
    pair: ["pare", "para", "par"],
    wholeWords: true,
  },
  tr: {
    cut: ["kesiniz", "kesilir", "kesim", "kesin", "kes"],
    onFold: ["katlama yerinde", "kat yerinde", "katlı", "katta"],
    foldLabel: ["katlama yeri", "kat yeri", "katlama"],
    and: ["ve"],
    fabrics: {
      main: ["ana kumaş", "kumaş"],
      contrast: ["kontrast"],
      lining: ["astar"],
      interfacing: ["vlieseline", "yapışkan", "tela"],
    },
    numbers: { bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6, yedi: 7, sekiz: 8 },
    pair: ["çift"],
    times: ["adet"],
    wholeWords: true,
  },
  "zh-Hans": {
    cut: ["裁剪", "裁", "剪"],
    onFold: ["连折", "对折", "折边"],
    foldLabel: ["对折线", "对折", "折边", "折线"],
    fabrics: {
      main: ["面料", "主布", "布料"],
      contrast: ["撞色", "拼色"],
      lining: ["里布", "里料", "衬里"],
      interfacing: ["粘合衬", "黏合衬", "衬"],
    },
    numbers: { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8 },
    pair: ["对"],
    // No spaces between words.
    wholeWords: false,
  },
  // Tamil (ta) isn't here yet: it needs words from a pattern printed in Tamil, which the corpus doesn't have.
};

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The words as alternatives, longest first, for building a larger expression. */
export function wordAlternatives(words: readonly string[]): string {
  return `(?:${[...words].sort((a, b) => b.length - a.length).map((w) => escape(w).replace(/\s+/g, "\\s+")).join("|")})`;
}

/** A matcher for any of the words, as whole words unless the language has none. Null with no words. */
export function wordsPattern(words: readonly string[] | undefined, wholeWords: boolean | undefined): string | null {
  if (!words?.length) return null;
  const body = wordAlternatives(words);
  return wholeWords === false ? body : `(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`;
}
