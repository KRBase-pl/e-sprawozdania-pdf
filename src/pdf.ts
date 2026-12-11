import pdfMake from 'pdfmake/build/pdfmake'
import vfs from 'pdfmake/build/vfs_fonts'
import type { Content, ContentTable, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces'

import { formatAmount, formatDate, formatSize, isZero } from './format'
import { LOGO_SVG } from './logo'
import type { AmountRow, Family, FieldRow, GroupRow, NoteRow, Row, Section, Statement, TaxRow } from './model'

pdfMake.addVirtualFileSystem(vfs)

const INK = '#14171c'
const MUTED = '#4b5563'
const FAINT = '#98a2b3'
const BORDER = '#e2e4e7'
const INSET = '#f6f7f8'
const PRIMARY = '#2f5fe0'

const SITE = 'krbase.pl'
const INDENT = 9
// a description longer than this gets the full width instead of the value column
const LONG_VALUE = 220

const FAMILY_NAMES: Record<Family, string> = {
	inna: 'Jednostka inna (zał. nr 1)',
	mala: 'Jednostka mała (zał. nr 5)',
	mikro: 'Jednostka mikro (zał. nr 4)',
	op: 'Organizacja pozarządowa (zał. nr 6)',
}

export interface PdfOptions {
	/** The KRBase wordmark in the header and the "wygenerowano w krbase.pl" link in the footer. On by default. */
	branding?: boolean
}

const rule = { hLineColor: () => BORDER, vLineWidth: () => 0 }

function amountCell(raw: string | null, bold: boolean, decimals: number, missing = '—'): TableCell {
	return {
		text: raw === null ? missing : formatAmount(raw, decimals),
		alignment: 'right',
		bold,
		color: raw === null || isZero(raw) ? FAINT : INK,
		noWrap: true,
	}
}

function amountsTable(rows: (AmountRow | GroupRow | FieldRow)[], decimals: number, unit: string): ContentTable {
	const positions = rows.filter((row): row is AmountRow => row.type === 'amount')
	// filing software writes 0.00 into every restated amount when nothing was restated: no column for that
	const restated = positions.some((row) => row.restated !== null && !isZero(row.restated))
	const coded = positions.some((row) => row.code)
	const values = restated ? 3 : 2
	const head = (text: string): TableCell => ({ text, style: 'tableHead', alignment: 'right' })
	const body: TableCell[][] = [
		[
			...(coded ? [{ text: '', style: 'tableHead' }] : []),
			{ text: `Kwoty ${unit}`, style: 'tableHead' },
			head('Bieżący rok obrotowy'),
			head('Poprzedni rok obrotowy'),
			...(restated ? [head('Poprzedni rok – dane przekształcone')] : []),
		],
	]
	for (const row of rows) {
		if (row.type !== 'amount') {
			const text = row.type === 'group' ? row.label : `${row.label}: ${row.value}`
			const code = row.type === 'group' ? row.code : undefined
			body.push([
				...(coded ? [{ text: code ?? '', color: FAINT, fontSize: 7.5, margin: [0, 5.6, 0, 0] } as TableCell] : []),
				{ text, colSpan: values + 1, bold: true, margin: [0, 5, 0, 1] },
				...Array(values).fill({}),
			])
			continue
		}
		// totals and the lettered lines (A, B, C…) carry the statement; their breakdown stays regular
		const bold = row.code ? !row.code.includes('.') : row.depth === 0
		body.push([
			...(coded ? [{ text: row.code ?? '', color: FAINT, fontSize: 7.5, margin: [0, 0.6, 0, 0] } as TableCell] : []),
			{
				text: row.label,
				bold,
				italics: row.custom === true,
				color: row.depth >= 3 ? MUTED : INK,
				margin: [row.depth * INDENT, 0, 0, 0],
			},
			amountCell(row.current, bold, decimals),
			amountCell(row.previous, bold, decimals),
			...(restated ? [amountCell(row.restated, bold, decimals)] : []),
		])
	}
	const amountWidth = restated ? 78 : 92
	return {
		table: {
			headerRows: 1,
			keepWithHeaderRows: 1,
			dontBreakRows: true,
			widths: [...(coded ? [40] : []), '*', amountWidth, amountWidth, ...(restated ? [amountWidth] : [])],
			body,
		},
		layout: {
			...rule,
			hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0 : 0.5),
			fillColor: (i) => (i === 0 ? INSET : null),
			paddingLeft: () => 6,
			paddingRight: () => 6,
			paddingTop: () => 3.5,
			paddingBottom: () => 3.5,
		},
		fontSize: 8.5,
	}
}

function fieldsTable(rows: (FieldRow | GroupRow)[]): ContentTable {
	const body: TableCell[][] = rows.map((row): TableCell[] => {
		const margin: [number, number, number, number] = [row.depth * INDENT, 0, 0, 0]
		if (row.type === 'group') {
			return [{ text: row.label, bold: true, colSpan: 2, fontSize: row.depth === 0 ? 9.5 : 8.5, margin: [margin[0], row.depth === 0 ? 6 : 2, 0, 0] }, {}]
		}
		if (row.value.length > LONG_VALUE || row.value.includes('\n')) {
			return [
				{
					stack: [
						{ text: row.label, color: MUTED, margin: [0, 0, 0, 3] },
						{ text: row.value, lineHeight: 1.25 },
					],
					colSpan: 2,
					margin,
				},
				{},
			]
		}
		return [
			{ text: row.label, color: MUTED, margin },
			{ text: row.value, color: INK },
		]
	})
	return {
		table: { widths: [190, '*'], body },
		layout: {
			...rule,
			hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0 : 0.5),
			paddingLeft: () => 6,
			paddingRight: () => 6,
			paddingTop: () => 4,
			paddingBottom: () => 4,
		},
		fontSize: 8.5,
	}
}

function taxTable(rows: TaxRow[], decimals: number, unit: string): ContentTable {
	const head = (text: string, extra: Partial<TableCell> = {}): TableCell => ({ text, style: 'tableHead', alignment: 'right', ...(extra as object) })
	const body: TableCell[][] = [
		[
			{ text: `Kwoty ${unit}`, style: 'tableHead', rowSpan: 2 },
			head('Rok bieżący', { colSpan: 3, alignment: 'center' }),
			{},
			{},
			head('Rok poprzedni', { colSpan: 3, alignment: 'center' }),
			{},
			{},
		],
		[{}, head('Łącznie'), head('Zyski kapitałowe'), head('Inne źródła'), head('Łącznie'), head('Zyski kapitałowe'), head('Inne źródła')],
	]
	for (const row of rows) {
		const bold = row.depth === 0
		body.push([
			{
				stack: [
					{ text: row.label, bold, italics: row.custom === true },
					...(row.legalBasis ? [{ text: `Podstawa prawna: ${row.legalBasis}`, color: FAINT, fontSize: 7 }] : []),
				],
				margin: [row.depth * INDENT, 0, 0, 0],
			},
			...[...row.current, ...row.previous].map((value) => amountCell(value, bold, decimals, '')),
		])
	}
	return {
		table: { headerRows: 2, dontBreakRows: true, widths: ['*', 52, 52, 52, 52, 52, 52], body },
		layout: {
			...rule,
			hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0 : 0.5),
			fillColor: (i) => (i < 2 ? INSET : null),
			paddingLeft: () => 4,
			paddingRight: () => 4,
			paddingTop: () => 3.5,
			paddingBottom: () => 3.5,
		},
		fontSize: 7.5,
	}
}

function note(row: NoteRow): Content {
	const stack: Content[] = []
	if (row.text) stack.push({ text: row.text, lineHeight: 1.25 })
	if (row.file) {
		stack.push({
			table: {
				widths: ['*'],
				body: [
					[
						{
							text: [
								{ text: 'Załącznik: ', color: MUTED },
								{ text: row.file.name, bold: true },
								{ text: `  ·  ${formatSize(row.file.size)}  ·  plik jest zapisany w XML sprawozdania`, color: MUTED },
							],
							fillColor: INSET,
						},
					],
				],
			},
			layout: { defaultBorder: false, paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 6, paddingBottom: () => 6 },
			margin: [0, row.text ? 5 : 0, 0, 0],
		})
	}
	return { stack, margin: [0, 0, 0, 10], fontSize: 8.5 }
}

/** Consecutive rows of one kind become one table, in the order the file has them. */
function sectionBody(section: Section, decimals: number, unit: string): Content[] {
	const out: Content[] = []
	const statement = section.rows.some((row) => row.type === 'amount')
	let run: Row[] = []
	const flush = () => {
		if (run.length === 0) return
		if (run[0]!.type === 'tax') out.push(taxTable(run as TaxRow[], decimals, unit))
		else if (statement) out.push(amountsTable(run as (AmountRow | GroupRow | FieldRow)[], decimals, unit))
		else out.push(fieldsTable(run as (FieldRow | GroupRow)[]))
		run = []
	}
	for (const row of section.rows) {
		if (row.type === 'note') {
			flush()
			out.push(note(row))
		} else if (run.length > 0 && (run[0]!.type === 'tax') !== (row.type === 'tax')) {
			flush()
			run.push(row)
		} else {
			run.push(row)
		}
	}
	flush()
	return out
}

function summary(statement: Statement): Content {
	const item = (label: string, value: string): TableCell => ({
		stack: [
			{ text: label, color: MUTED, fontSize: 7.5, margin: [0, 0, 0, 2] },
			{ text: value, fontSize: 9.5, bold: true },
		],
	})
	const form = [statement.code, statement.schemaVersion && `wersja ${statement.schemaVersion}`].filter(Boolean).join(' · ')
	return {
		table: {
			widths: ['*', '*', '*'],
			body: [
				[item('NIP', statement.entity.nip ?? '—'), item('KRS', statement.entity.krs ?? '—'), item('Data sporządzenia', formatDate(statement.preparedDate))],
				[
					item('Rodzaj sprawozdania', FAMILY_NAMES[statement.family]),
					item('Wzór', form || '—'),
					item('Kwoty', statement.unit === 'thousands' ? 'w tysiącach złotych' : 'w złotych'),
				],
			],
		},
		layout: {
			defaultBorder: false,
			fillColor: () => INSET,
			paddingLeft: () => 12,
			paddingRight: () => 12,
			paddingTop: (i) => (i === 0 ? 12 : 6),
			paddingBottom: (i) => (i === 1 ? 12 : 6),
		},
		margin: [0, 14, 0, 4],
	}
}

function definition(statement: Statement, options: PdfOptions): TDocumentDefinitions {
	const branding = options.branding !== false
	const unit = statement.unit === 'thousands' ? 'w tysiącach złotych' : 'w złotych'
	// a złoty amount is read to the grosz; thousands are shown as filed
	const decimals = statement.unit === 'thousands' ? 0 : 2
	const period = `${formatDate(statement.periodStart)} – ${formatDate(statement.periodEnd)}`
	const name = statement.entity.name ?? 'Sprawozdanie finansowe'
	const content: Content[] = [
		{ text: name, fontSize: 17, bold: true, lineHeight: 1.15 },
		{ text: `Sprawozdanie finansowe za okres ${period}`, fontSize: 10.5, color: MUTED, margin: [0, 5, 0, 0] },
		summary(statement),
	]
	for (const section of statement.sections) {
		content.push({ text: section.title, fontSize: 12.5, bold: true, margin: [0, 20, 0, 8], headlineLevel: 1 })
		content.push(...sectionBody(section, decimals, unit))
	}
	return {
		pageSize: 'A4',
		pageMargins: [40, 62, 40, 50],
		info: {
			title: `Sprawozdanie finansowe – ${name} – ${period}`,
			creator: SITE,
			producer: SITE,
		},
		defaultStyle: { font: 'Roboto', fontSize: 9, color: INK },
		styles: { tableHead: { fontSize: 7.5, color: MUTED, bold: false } },
		header: () => ({
			columns: [
				branding ? { svg: LOGO_SVG, width: 62 } : { text: '' },
				{ text: 'Wizualizacja sprawozdania finansowego', alignment: 'right', fontSize: 7.5, color: FAINT, margin: [0, 5, 0, 0] },
			],
			margin: [40, 26, 40, 0],
		}),
		footer: (page: number, pages: number) => ({
			columns: [
				{
					text: [
						...(branding
							? ['Wizualizacja wygenerowana w ', { text: SITE, link: `https://${SITE}`, color: PRIMARY }, '. ']
							: ['Wizualizacja. ']),
						'Dokument nie jest sprawozdaniem finansowym – jest nim wyłącznie podpisany plik XML.',
					],
					width: '*',
				},
				{ text: `Strona ${page} z ${pages}`, alignment: 'right', width: 70 },
			],
			fontSize: 7,
			color: FAINT,
			margin: [40, 18, 40, 0],
		}),
		// a section heading never stays alone at the bottom of a page
		pageBreakBefore: (node, queries) => node.headlineLevel === 1 && queries.getFollowingNodesOnPage().length === 0,
		content,
	}
}

/** Draws a parsed statement as an A4 PDF. */
export async function renderPdf(statement: Statement, options: PdfOptions = {}): Promise<Uint8Array> {
	return pdfMake.createPdf(definition(statement, options)).getBuffer()
}

/** `sprawozdanie-finansowe-0000956610-2025.pdf` */
export function pdfFilename(statement: Statement): string {
	const id = statement.entity.krs ?? statement.entity.nip
	const year = statement.periodEnd?.slice(0, 4)
	return ['sprawozdanie-finansowe', id, year].filter(Boolean).join('-') + '.pdf'
}
