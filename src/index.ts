import { type ParseOptions, parseStatement } from './parse'
import { type PdfOptions, renderPdf } from './pdf'

export * from './model'
export { formatAmount, formatDate } from './format'
export { type ParseOptions, parseStatement } from './parse'
export { type PdfOptions, pdfFilename, renderPdf } from './pdf'

/** XML of an e-sprawozdanie finansowe in, PDF out. */
export async function xmlToPdf(xml: string | Uint8Array, options: ParseOptions & PdfOptions = {}): Promise<Uint8Array> {
	return renderPdf(parseStatement(xml, options), options)
}
