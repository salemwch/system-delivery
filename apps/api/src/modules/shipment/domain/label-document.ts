import { directionOf } from "../../../shared/documents/index.js";
import type { DocumentLocale } from "../../../shared/documents/index.js";
import { escapeHtml } from "../../../shared/http/index.js";

/**
 * The parcel label (docs/01-mvp-scope.md §4.2 #2.15, #2.16).
 *
 * 100 × 150 mm, the common thermal label size, one page per box: a consignment
 * of three boxes prints three labels, "1/3" to "3/3", all carrying the same code.
 * Read at arm's length on a shelf, so the city and the cash amount are the
 * largest things on it after the code.
 *
 * Pure — no I/O, no framework.
 */
export interface LabelData {
  readonly trackingNumber: string;
  /** Inline SVG markup, never a URL: a label must print with no second request. */
  readonly qrSvg: string;
  readonly senderName: string;
  readonly senderPhone: string;
  readonly recipientName: string;
  readonly recipientPhone: string;
  readonly city: string | null;
  readonly addressLines: readonly string[];
  readonly accessNotes: string | null;
  readonly parcelCount: number;
  /** Formatted with the currency's own exponent. Null when nothing is collected. */
  readonly codAmount: string | null;
  readonly currency: string;
  readonly externalReference: string | null;
}

interface Words {
  readonly title: string;
  readonly from: string;
  readonly to: string;
  readonly cod: string;
  readonly noCod: string;
  readonly reference: string;
}

const WORDS: Readonly<Record<DocumentLocale, Words>> = {
  ar: {
    title: "ملصقات الطرود",
    from: "المرسل",
    to: "المرسل إليه",
    cod: "يُحصّل عند التسليم",
    noCod: "مدفوع مسبقا",
    reference: "المرجع",
  },
  fr: {
    title: "Étiquettes colis",
    from: "Expéditeur",
    to: "Destinataire",
    cod: "À encaisser",
    noCod: "Déjà payé",
    reference: "Réf.",
  },
  en: {
    title: "Parcel labels",
    from: "Sender",
    to: "Recipient",
    cod: "Collect",
    noCod: "Already paid",
    reference: "Ref.",
  },
};

export function renderLabels(
  labels: readonly LabelData[],
  courierName: string,
  locale: DocumentLocale,
): string {
  const words = WORDS[locale];
  const pages = labels.flatMap((label) =>
    Array.from({ length: label.parcelCount }, (_, index) =>
      renderLabel(label, index + 1, courierName, words),
    ),
  );
  return `<!doctype html>
<html lang="${locale}" dir="${directionOf(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(words.title)}</title>
<style>
  @page { size: 100mm 150mm; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #000; background: #fff;
         font-family: system-ui, "Segoe UI", Tahoma, Arial, sans-serif; font-size: 10pt; line-height: 1.3; }
  .label { inline-size: 100mm; block-size: 150mm; padding: 5mm; overflow: hidden;
           display: flex; flex-direction: column; gap: 2.5mm; break-after: page; }
  .label:last-child { break-after: auto; }
  .head { display: flex; justify-content: space-between; align-items: baseline; font-weight: 700;
          border-block-end: 1pt solid #000; padding-block-end: 1.5mm; }
  .code { text-align: center; }
  .code svg { inline-size: 42mm; block-size: 42mm; }
  /* Latin and left to right even on an Arabic label: these are read aloud. */
  .ltr { direction: ltr; unicode-bidi: isolate; }
  .tracking { font-family: ui-monospace, Consolas, monospace; font-size: 14pt; font-weight: 700; }
  .city { font-size: 20pt; font-weight: 800; line-height: 1.1; }
  .caption { font-size: 7.5pt; color: #333; }
  .name { font-size: 12pt; font-weight: 700; }
  .cod { display: flex; justify-content: space-between; align-items: center; border: 1.5pt solid #000;
         padding: 1.5mm 3mm; font-weight: 700; }
  .cod strong { font-size: 16pt; }
  .from { margin-block-start: auto; border-block-start: 0.6pt solid #000; padding-block-start: 1.5mm; font-size: 8.5pt; }
  @media screen { .label { border: 1px dashed #999; margin: 4mm auto; } }
</style>
</head>
<body>
${pages.join("\n")}
</body>
</html>`;
}

function renderLabel(label: LabelData, box: number, courierName: string, words: Words): string {
  const e = escapeHtml;
  const lines = label.addressLines.map((line) => `<div>${e(line)}</div>`).join("");
  return `<section class="label">
  <div class="head"><span>${e(courierName)}</span><span class="ltr">${String(box)}/${String(label.parcelCount)}</span></div>
  <div class="code">${label.qrSvg}<div class="tracking ltr">${e(label.trackingNumber)}</div></div>
  <div>
    <div class="caption">${e(words.to)}</div>
    ${label.city === null ? "" : `<div class="city">${e(label.city)}</div>`}
    <div class="name">${e(label.recipientName)}</div>
    <div class="ltr">${e(label.recipientPhone)}</div>
    ${lines}
    ${label.accessNotes === null ? "" : `<div>${e(label.accessNotes)}</div>`}
  </div>
  ${
    label.codAmount === null
      ? `<div class="cod"><span>${e(words.noCod)}</span></div>`
      : `<div class="cod"><span>${e(words.cod)}</span><strong class="ltr">${e(label.codAmount)} ${e(label.currency)}</strong></div>`
  }
  <div class="from">
    <span class="caption">${e(words.from)}</span> ${e(label.senderName)} · <span class="ltr">${e(label.senderPhone)}</span>
    ${label.externalReference === null ? "" : `<div><span class="caption">${e(words.reference)}</span> <span class="ltr">${e(label.externalReference)}</span></div>`}
  </div>
</section>`;
}
