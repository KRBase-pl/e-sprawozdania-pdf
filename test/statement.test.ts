import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { type AmountRow, type Row, UnsupportedStatementError, formatAmount, parseStatement, pdfFilename, renderPdf } from '../src/index'

const xml = readFileSync(join(import.meta.dir, 'fixtures', 'mikro.xml'), 'utf8')
const statement = parseStatement(xml)
const rows = (kind: string): Row[] => statement.sections.find((section) => section.kind === kind)?.rows ?? []
const amounts = (kind: string) => rows(kind).filter((row): row is AmountRow => row.type === 'amount')

test('reads the header and the entity', () => {
	expect(statement).toMatchObject({
		root: 'JednostkaMikro',
		family: 'mikro',
		code: 'SFJMIZ (1)',
		schemaVersion: '1-3',
		unit: 'PLN',
		periodEnd: '2025-12-31',
		entity: { name: 'PRZYKŁADOWA SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ', nip: '1111111111', krs: '0000000000' },
	})
	expect(statement.sections.map((section) => section.kind)).toEqual(['info', 'balance', 'income', 'notes'])
})

test('labels positions from the official schema and keeps amounts as filed', () => {
	expect(amounts('balance').map((row) => [row.code, row.label, row.depth, row.current, row.previous])).toEqual([
		[undefined, 'Aktywa razem', 0, '1500.5', '1000'],
		['A', 'Aktywa trwałe, w tym środki trwałe', 1, '0', '0'],
		['B', 'Aktywa obrotowe, w tym:', 1, '1500.5', '1000'],
		[undefined, '- zapasy', 2, '500.5', '0'],
		[undefined, 'środki na rachunku bankowym', 2, '1000', '1000'],
		[undefined, 'Pasywa razem', 0, '1500.5', '1000'],
		['A', 'Kapitał (fundusz) własny, w tym:', 1, '1500.5', '1000'],
	])
	expect(amounts('balance')[4]!.custom).toBe(true)
	expect(amounts('income').map((row) => row.code)).toEqual(['A', 'B', 'B.I', 'F'])
})

test('shows yes/no fields, dates and attachments in readable form', () => {
	const fields = rows('info').filter((row) => row.type === 'field')
	expect(fields.find((row) => row.label === 'Data do')?.value).toBe('31.12.2025')
	expect(fields.filter((row) => row.value === 'TAK')).toHaveLength(2)
	expect(rows('notes')).toEqual([{ type: 'note', text: 'Informacje uzupełniające do bilansu', file: { name: 'informacje.txt', size: 10 } }])
})

test('never surfaces anything from a signature block', () => {
	expect(JSON.stringify(statement)).not.toMatch(/PESEL|Kowalski|00000000000/)
})

test('finds a statement that a signature wraps in base64', () => {
	const wrapped = `<Signatures><Signature><Object>${Buffer.from(xml).toString('base64')}</Object></Signature></Signatures>`
	expect(parseStatement(wrapped).entity.krs).toBe('0000000000')
})

test('names the schema of a statement it has no layout for', () => {
	const failure = (input: string) => {
		try {
			parseStatement(input)
		} catch (error) {
			return error instanceof UnsupportedStatementError ? [error.reason, error.family] : ['other']
		}
		return ['parsed']
	}
	expect(failure('<Faktura><Naglowek/></Faktura>')).toEqual(['not_a_statement', undefined])
	expect(failure('<Bank><Naglowek/></Bank>')).toEqual(['unsupported_family', 'bank'])
	expect(failure('<ASIWTys><Naglowek/></ASIWTys>')).toEqual(['unsupported_family', 'asi'])
	expect(failure('<FunduszInwestycyjny><Naglowek/></FunduszInwestycyjny>')).toEqual(['unsupported_family', 'fundusz'])
	expect(failure('<Dokument><TrescDokumentu><SKOK><Naglowek/></SKOK></TrescDokumentu></Dokument>')).toEqual(['unsupported_family', 'skok'])
	const bank = `<SkonsolidowanaJednostkaInna><Naglowek/>${'<Pozycja/>'.repeat(40)}</SkonsolidowanaJednostkaInna>`
	const signed = `<Signatures><Signature><Object>${Buffer.from(bank).toString('base64')}</Object></Signature></Signatures>`
	expect(failure(signed)).toEqual(['unsupported_family', 'skonsolidowane'])
})

test('reads a file with the labels of the schema its structure matches, whatever its version stamp says', () => {
	expect(statement.generation).toBe('1.3')
	// the same structure under a stamp that filing software also used for the 2018 schemas
	expect(parseStatement(xml.replace('wersjaSchemy="1-3"', 'wersjaSchemy="1-0E"')).generation).not.toBe('1.0')

	// the 2018 schemas: no separate NIP and KRS fields, one "numer w rejestrze" holding either
	const old = parseStatement(
		xml
			.replace('wersjaSchemy="1-3"', 'wersjaSchemy="1-2"')
			.replace(/<P_1C>1111111111<\/P_1C>\s*<P_1D>0000000000<\/P_1D>/, '<P_1C><ns1:KRS>0000000000</ns1:KRS></P_1C>'),
	)
	expect(old.generation).toBe('1.0')
	expect(old.entity).toMatchObject({ krs: '0000000000', nip: null })
	const labels = old.sections[0]!.rows.map((row) => ('label' in row ? row.label : ''))
	expect(labels).toContain('Numer we własciwym rejestrze sądowym albo ewidencji')
	expect(labels).not.toContain('Identyfikator podatkowy NIP')
})

test('formats amounts without rounding', () => {
	expect(formatAmount('439519.71', 2)).toBe('439 519,71')
	expect(formatAmount('1022.5', 2)).toBe('1 022,50')
	expect(formatAmount('-504502.34', 2)).toBe('-504 502,34')
	expect(formatAmount('18836')).toBe('18 836')
	expect(formatAmount(null)).toBe('—')
})

test('renders a PDF', async () => {
	const pdf = await renderPdf(statement)
	expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-')
	expect(pdfFilename(statement)).toBe('sprawozdanie-finansowe-0000000000-2025.pdf')
})
