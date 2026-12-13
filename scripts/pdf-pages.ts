/** Text of each page of a PDF, one string per page with lines split by "\n". Uses unpdf (pure JS, no native build). */
import { extractText, getDocumentProxy } from "unpdf";

export async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  return text;
}
