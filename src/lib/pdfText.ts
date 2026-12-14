// Reads the text inside a PDF in the browser (AI assistant, Step 17), so the
// AI can answer guests' questions from it. Uses Mozilla's pdf.js
// (pdfjs-dist). Nothing is sent anywhere: the file is read on this computer
// and only the text is saved in the documents table.
//
// pdf.js is loaded only when a PDF is read, so the rest of the admin panel
// stays small.

/** The most text saved per PDF (the database allows the same). */
export const MAX_PDF_TEXT_CHARS = 100_000;

/** Turns the raw text into tidy paragraphs. */
export function tidyPdfText(raw: string): string {
  return raw
    .replace(/\r/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_PDF_TEXT_CHARS);
}

/** Returns the PDF's text, or "" if it has none (for example a scanned photo of paper). */
export async function extractPdfText(data: ArrayBuffer | Blob): Promise<string> {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const bytes = new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
  const task = pdfjs.getDocument({ data: bytes });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    let total = 0;
    for (let n = 1; n <= pdf.numPages && total < MAX_PDF_TEXT_CHARS; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) {
        if (!("str" in item)) continue;
        text += item.str + (item.hasEOL ? "\n" : "");
      }
      pages.push(text);
      total += text.length;
    }
    return tidyPdfText(pages.join("\n\n"));
  } finally {
    await task.destroy();
  }
}

/** "1,234 words", for the Documents page. */
export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}
