import { formatDate } from './format'
import labels from './labels.json'
import {
	type AmountRow,
	type Attachment,
	type Family,
	type Row,
	type Section,
	type SectionKind,
	type Statement,
	type TaxAmounts,
	UnsupportedStatementError,
} from './model'
import { type XmlNode, child, decodeXml, descendants, parseXml } from './xml'

interface Def {
	l?: string
	t?: string
	k?: string
	e?: string
}

const ROOTS = labels.roots as Record<string, Record<string, Def>>
const ENUMS = labels.enums as Record<string, Record<string, string>>
const TYPES = labels.types as Record<string, Record<string, Def>>

const FAMILIES: Record<string, Family> = {
	JednostkaInna: 'inna',
	JednostkaMala: 'mala',
	JednostkaMikro: 'mikro',
	JednostkaOp: 'op',
}

// Ministry schemas this package has no layout for yet, by root element: the key reported in the error, and a name
const OTHER_FAMILIES: Record<string, [key: string, name: string]> = {
	Bank: ['bank', 'bank'],
	ZakladUbezpieczen: ['ubezpieczenia', 'zakład ubezpieczeń lub reasekuracji'],
	DomMaklerski: ['dom_maklerski', 'dom maklerski'],
	ASI: ['asi', 'alternatywna spółka inwestycyjna'],
	SKOK: ['skok', 'spółdzielcza kasa oszczędnościowo-kredytowa'],
	MSKOK: ['skok', 'mała spółdzielcza kasa oszczędnościowo-kredytowa'],
	FunduszInwestycyjny: ['fundusz', 'fundusz inwestycyjny'],
	FunduszInwestycyjnyPolaczony: ['fundusz', 'połączone sprawozdanie funduszu inwestycyjnego'],
	FunduszInwestycyjnyPolaczonySubfundusze: ['fundusz', 'fundusz inwestycyjny z wydzielonymi subfunduszami'],
	SkonsolidowanaJednostkaInna: ['skonsolidowane', 'skonsolidowane sprawozdanie grupy kapitałowej'],
	SkonsolidowanyZakladUbezpieczen: ['skonsolidowane', 'skonsolidowane sprawozdanie zakładu ubezpieczeń'],
	SkonsolidowanyDomMaklerski: ['skonsolidowane', 'skonsolidowane sprawozdanie domu maklerskiego'],
	// these two only wrap a statement drawn up under other rules: it rides along as an attached file, with no positions
	JednostkaEmitent: ['emitent', 'sprawozdanie emitenta sporządzone według MSR'],
	OrganizacjaInna: ['inna_organizacja', 'sprawozdanie sporządzone na podstawie przepisów innych niż ustawa o rachunkowości'],
}

// shared address and date types come from a schema the Ministry does not publish with the statement structures
const FALLBACK_LABELS: Record<string, string> = {
	NazwaFirmy: 'Nazwa firmy',
	Siedziba: 'Siedziba',
	Adres: 'Adres',
	AdresPol: 'Adres',
	AdresZagr: 'Adres zagraniczny',
	KodKraju: 'Kod kraju',
	Wojewodztwo: 'Województwo',
	Powiat: 'Powiat',
	Gmina: 'Gmina',
	Ulica: 'Ulica',
	NrDomu: 'Nr budynku',
	NrLokalu: 'Nr lokalu',
	Miejscowosc: 'Miejscowość',
	KodPocztowy: 'Kod pocztowy',
	Poczta: 'Poczta',
	KodPKD: 'Kod PKD',
	DataOd: 'Data od',
	DataDo: 'Data do',
	DataDoOpis: 'Data do',
	NazwaPozycji: 'Nazwa pozycji',
	Opis: 'Opis',
}

const SECTIONS: [prefix: string, kind: SectionKind, title: string][] = [
	['Bilans', 'balance', 'Bilans'],
	['RZiS', 'income', 'Rachunek zysków i strat'],
	['ZestZmianWKapitale', 'equity', 'Zestawienie zmian w kapitale (funduszu) własnym'],
	['RachPrzeplywow', 'cashflow', 'Rachunek przepływów pieniężnych'],
	['Wprowadzenie', 'info', 'Wprowadzenie do sprawozdania finansowego'],
	['InformacjeOgolne', 'info', 'Informacje ogólne'],
	['DodatkoweInformacje', 'notes', 'Dodatkowe informacje i objaśnienia'],
	['InformacjeUzupelniajace', 'notes', 'Informacje uzupełniające do bilansu'],
	['InformacjaDodatkowa', 'notes', 'Informacja dodatkowa'],
]

const TAX_ELEMENT = 'InformacjaDodatkowaDotyczacaPodatkuDochodowego'
const TAX_TITLE = 'Rozliczenie różnicy pomiędzy podstawą opodatkowania podatkiem dochodowym a wynikiem finansowym brutto'
const AMOUNT_KEYS = new Set(['KwotaA', 'KwotaB', 'KwotaB1'])
const TAX_PARTS = new Set(['RB', 'RP', 'Kwota', 'Kwoty', 'NazwaPozycji', 'PodstawaPrawna'])
// signature blocks carry the signers' names and PESEL numbers; nothing in them is part of the statement
const SIGNATURES = new Set(['Signature', 'Signatures'])
const STATEMENT_KINDS = new Set<SectionKind>(['balance', 'income', 'equity', 'cashflow'])

export interface ParseOptions {
	/** Keep the base64 content of attached files in the result. Off by default: attachments can be several MB. */
	includeFiles?: boolean
}

const text = (node: XmlNode, name: string): string | null => child(node, name)?.text || null

function labelFor(def: Def | undefined, name: string): string {
	return def?.l ?? FALLBACK_LABELS[name] ?? name.replace(/_/g, ' ')
}

/**
 * Schema documentation doubles as a filling instruction ("Numer KRS. Pole obowiązkowe dla jednostek wpisanych do…").
 * As a field label only its first sentence is wanted.
 */
function fieldLabel(def: Def | undefined, name: string): string {
	// the 2026 schemas append the legend of a yes/no field to its label: "…: 1 - sprawozdanie sporządzone przy…"
	const label = labelFor(def, name).replace(/:\s*1\s*[-–]\s.*$/, '').replace(/,$/, '')
	const first = label.split(/\.\s+(?=\p{Lu})/u)[0]!
	return first.length >= 8 && !/\b(art|ust|pkt|nr|poz|r)$/i.test(first) ? first.replace(/\.$/, '') : label
}

function fieldValue(raw: string, def: Def | undefined): string {
	if (def?.k === 'b' || raw === 'true' || raw === 'false') return raw === 'true' ? 'TAK' : raw === 'false' ? 'NIE' : raw
	if (def?.k === 'c') return raw === '1' ? 'TAK' : raw === '2' ? 'NIE' : raw
	if (def?.e) return ENUMS[def.e]?.[raw] ?? raw
	return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? formatDate(raw) : raw
}

/** `Aktywa_A_II_1` → `A.II.1`. Lines the layout lists with a dash ("– od jednostek powiązanych") have no number. */
function positionCode(name: string, label: string): string | undefined {
	if (/^[-–]/.test(label)) return undefined
	const parts = name.replace(/^(Aktywa|Pasywa)_?/, '').split('_').filter(Boolean)
	if (parts.length === 0 || !parts.every((part) => /^([A-Z]{1,2}|[IVX]+|\d+)$/.test(part))) return undefined
	// below the first level a letter is a lower-case point of the layout: A.II.1.a. After a digit even "I" is that
	// letter (B.III.3.i), elsewhere I, V and X are Roman numerals.
	return parts
		.map((part, i) => (i > 0 && (/^\d+$/.test(parts[i - 1]!) ? /^[A-Z]$/ : /^[A-HJ-UWYZ]$/).test(part) ? part.toLowerCase() : part))
		.join('.')
}

function amounts(node: XmlNode): Pick<AmountRow, 'current' | 'previous' | 'restated'> {
	return { current: text(node, 'KwotaA'), previous: text(node, 'KwotaB'), restated: text(node, 'KwotaB1') }
}

function walkPositions(el: XmlNode, typeKey: string | undefined, depth: number, rows: Row[], coded: boolean): void {
	for (const node of el.children) {
		if (AMOUNT_KEYS.has(node.name) || SIGNATURES.has(node.name)) continue
		if (node.name.startsWith('PozycjaUszczegolawiajaca')) {
			const label = text(node, 'NazwaPozycji') ?? ''
			rows.push({ type: 'amount', label, depth, ...amounts(child(node, 'KwotyPozycji') ?? node), custom: true })
			continue
		}
		const def = typeKey ? TYPES[typeKey]?.[node.name] : undefined
		const label = labelFor(def, node.name)
		if (node.children.some((c) => AMOUNT_KEYS.has(c.name))) {
			rows.push({ type: 'amount', code: coded ? positionCode(node.name, label) : undefined, label, depth, ...amounts(node) })
			walkPositions(node, def?.t, depth + 1, rows, coded)
		} else if (node.children.length > 0) {
			// a part with no amounts of its own (the variant wrapper RZiSKalk, the operating cash flows "A"):
			// a heading, its positions stay at the same level
			rows.push({ type: 'group', code: coded ? positionCode(node.name, label) : undefined, label, depth })
			walkPositions(node, def?.t, depth, rows, coded)
		} else if (node.text) {
			rows.push({ type: 'field', label, value: fieldValue(node.text, def), depth })
		}
	}
}

function walkFields(el: XmlNode, typeKey: string | undefined, depth: number, rows: Row[]): void {
	for (const node of el.children) {
		if (SIGNATURES.has(node.name)) continue
		const def = typeKey ? TYPES[typeKey]?.[node.name] : undefined
		const label = fieldLabel(def, node.name)
		const name = text(node, 'NazwaPozycji')
		if (name !== null && node.children.every((c) => c.name === 'NazwaPozycji' || c.name === 'Opis')) {
			// the filer's own item: its name is the label, its descriptions the value
			const value = node.children.filter((c) => c.name === 'Opis' && c.text).map((c) => c.text)
			rows.push({ type: 'field', label: name, value: value.join('\n\n'), depth })
		} else if (node.children.length > 0) {
			rows.push({ type: 'group', label, depth })
			walkFields(node, def?.t, depth + 1, rows)
		} else if (node.text) {
			const value = fieldValue(node.text, def)
			const last = rows.at(-1)
			if (last?.type === 'field' && last.label === label && last.depth === depth) {
				// several PKD codes read better on one line; a text field holds 3500 characters, so filing software
				// splits a longer description over repeated elements
				last.value += value.length < 24 && last.value.length < 200 ? `, ${value}` : ` ${value}`
			} else {
				rows.push({ type: 'field', label, value, depth })
			}
		}
	}
}

function attachment(node: XmlNode, includeFiles: boolean): Attachment {
	const data = (child(node, 'Zawartosc')?.text ?? '').replace(/\s+/g, '')
	const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
	return {
		name: text(node, 'Nazwa') ?? '',
		size: Math.max(0, Math.floor((data.length * 3) / 4) - padding),
		...(includeFiles ? { data } : {}),
	}
}

function legalBasis(node: XmlNode | undefined): string | undefined {
	if (!node) return undefined
	const parts = [
		['art.', text(node, 'Art')],
		['ust.', text(node, 'Ust')],
		['pkt', text(node, 'Pkt')],
		['lit.', text(node, 'Lit')],
	].filter(([, value]) => value)
	return parts.length ? parts.map(([prefix, value]) => `${prefix} ${value}`).join(' ') : undefined
}

function taxAmounts(node: XmlNode | undefined): { values: TaxAmounts; basis?: string } {
	if (!node) return { values: [null, null, null] }
	if (node.children.length === 0) return { values: [node.text || null, null, null] }
	const holder = child(node, 'Kwota') ?? node
	return {
		values: [text(holder, 'KwotaA'), text(holder, 'KwotaB'), text(holder, 'KwotaC')],
		basis: legalBasis(child(node, 'PodstawaPrawna')),
	}
}

function walkTax(el: XmlNode, typeKey: string | undefined, depth: number, rows: Row[]): void {
	for (const node of el.children) {
		if (TAX_PARTS.has(node.name)) continue
		const def = typeKey ? TYPES[typeKey]?.[node.name] : undefined
		const custom = node.name === 'PozycjaUzytkownika' || node.name === 'Podpozycja'
		const holder = child(node, 'RB') || child(node, 'RP') ? node : (child(node, 'Kwota') ?? child(node, 'Kwoty'))
		const current = taxAmounts(holder && child(holder, 'RB'))
		const previous = taxAmounts(holder && child(holder, 'RP'))
		const basis = current.basis ?? previous.basis
		rows.push({
			type: 'tax',
			label: custom ? (text(node, 'NazwaPozycji') ?? '') : labelFor(def, node.name),
			depth,
			current: current.values,
			previous: previous.values,
			...(basis ? { legalBasis: basis } : {}),
			...(custom ? { custom: true as const } : {}),
		})
		walkTax(node, def?.t, depth + 1, rows)
	}
}

function sectionMeta(name: string, def: Def | undefined): { kind: SectionKind; title: string } {
	for (const [prefix, kind, title] of SECTIONS) {
		if (name.startsWith(prefix)) return { kind, title }
	}
	return { kind: 'other', title: labelFor(def, name) }
}

function buildSections(root: XmlNode, rootType: string, includeFiles: boolean): Section[] {
	const sections: Section[] = []
	for (const node of root.children) {
		if (node.name === 'Naglowek' || SIGNATURES.has(node.name)) continue
		const def = TYPES[rootType]?.[node.name]
		const { kind, title } = sectionMeta(node.name, def)
		const rows: Row[] = []
		let tax: Section | undefined
		if (STATEMENT_KINDS.has(kind)) {
			// the equity statement numbers its lines "I.a", "1.1", "a)": element names do not map onto that cleanly
			walkPositions(node, def?.t, 0, rows, kind !== 'equity')
		} else if (kind === 'notes') {
			for (const item of node.children) {
				const itemDef = def?.t ? TYPES[def.t]?.[item.name] : undefined
				if (item.name === TAX_ELEMENT) {
					tax = { id: item.name, kind: 'tax', title: TAX_TITLE, rows: [] }
					walkTax(item, itemDef?.t, 0, tax.rows)
				} else if (child(item, 'Opis') || child(item, 'Plik')) {
					const plik = child(item, 'Plik')
					const file = plik && attachment(plik, includeFiles)
					const description = text(item, 'Opis') ?? ''
					// filing software often puts the file name in the description
					rows.push({ type: 'note', text: description === file?.name ? '' : description, ...(file ? { file } : {}) })
				} else {
					walkFields({ ...item, children: [item] }, def?.t, 0, rows)
				}
			}
		} else {
			walkFields(node, def?.t, 0, rows)
		}
		if (rows.length > 0) sections.push({ id: node.name, kind, title, rows })
		if (tax && tax.rows.length > 0) sections.push(tax)
	}
	return sections
}

function base64ToBytes(value: string): Uint8Array {
	const binary = atob(value.replace(/\s+/g, ''))
	const bytes = new Uint8Array(binary.length)
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
	return bytes
}

const baseName = (name: string) => name.replace(/WTys$/, '')

/** The statement element, wherever it sits: bare, inside a `Dokument` envelope, or base64-encoded in a signature. */
function locate(doc: XmlNode, level = 0): XmlNode {
	for (const node of descendants(doc)) {
		if (baseName(node.name) in FAMILIES) return node
	}
	// a statement of another family found inside a signature: reported unless a supported one turns up as well
	let wrapped: UnsupportedStatementError | undefined
	if (level < 2) {
		for (const node of descendants(doc)) {
			// "<" encodes to "P" followed by D–H, a UTF-8 byte order mark to "77u/"
			if (node.children.length > 0 || node.text.length < 200 || !/^\s*(P[D-H]|77u\/)/.test(node.text)) continue
			try {
				return locate(parseXml(decodeXml(base64ToBytes(node.text))), level + 1)
			} catch (error) {
				// usually not a statement at all: an attachment, a certificate, another signature
				if (error instanceof UnsupportedStatementError && error.reason === 'unsupported_family') wrapped ??= error
			}
		}
	}
	const top = doc.children[0]
	const candidates = [top, ...(top ? (child(top, 'TrescDokumentu')?.children ?? []) : [])]
	const other = candidates.map((node) => node && OTHER_FAMILIES[baseName(node.name)]).find(Boolean)
	if (other) {
		const [key, name] = other
		throw new UnsupportedStatementError('unsupported_family', `Ten rodzaj sprawozdania nie jest jeszcze obsługiwany: ${name}.`, key)
	}
	if (wrapped) throw wrapped
	throw new UnsupportedStatementError(
		'not_a_statement',
		'Plik nie zawiera e-sprawozdania finansowego w strukturze Ministerstwa Finansów.',
	)
}

const structural = (name: string) =>
	!AMOUNT_KEYS.has(name) && name !== 'KwotaC' && !name.startsWith('PozycjaUszczegolawiajaca') && !SIGNATURES.has(name)

/** How many elements of the file a schema cannot place: unknown names, and groups where it expects a value or the reverse. */
function misfit(el: XmlNode, typeKey: string | undefined): number {
	let count = 0
	for (const node of el.children) {
		if (!structural(node.name)) continue
		const def = typeKey ? TYPES[typeKey]?.[node.name] : undefined
		const grouped = node.children.some((c) => structural(c.name))
		if (!def || (!grouped && node.text !== '' && def.t !== undefined)) count += 1
		else if (grouped) count += misfit(node, def.t)
	}
	return count
}

/**
 * Which set of schemas a file was written against. The intro was renumbered between generations (P_1B is the address
 * until 2025 and the legal form from 2026; the 2018 schemas hold NIP and KRS in one field), so a file is read with
 * the labels of its own generation. The version stamp names it, but filing software has written `1-0E` for more than
 * one, so the generation whose schema fits the file's structure best wins and the stamp only breaks a tie.
 */
function generationOf(root: XmlNode, rootName: string, code: string | null, schemaVersion: string | null): string {
	const stamped = code?.includes('(2)') ? '2.0E' : schemaVersion === '1-3' ? '1.3' : schemaVersion?.startsWith('1-0') ? '1.0' : '1.2'
	const candidates = [stamped, ...Object.keys(ROOTS).filter((generation) => generation !== stamped)]
	let best = stamped
	let lowest = Infinity
	for (const generation of candidates) {
		const type = ROOTS[generation]?.[rootName]?.t
		if (!type) continue
		const score = misfit(root, type)
		if (score < lowest) {
			best = generation
			lowest = score
		}
	}
	return best
}

function entityOf(root: XmlNode, rootType: string): Statement['entity'] {
	const entity: Statement['entity'] = { name: null, nip: null, krs: null }
	for (const section of root.children) {
		const sectionDef = TYPES[rootType]?.[section.name]
		const identity = child(section, 'P_1')
		if (!identity) continue
		const identityType = sectionDef?.t ? TYPES[sectionDef.t]?.P_1?.t : undefined
		for (const node of identity.children) {
			const label = (identityType ? TYPES[identityType]?.[node.name]?.l : undefined) ?? ''
			if (label.includes('NIP')) entity.nip = node.text || null
			else if (label.includes('KRS')) entity.krs = node.text || null
		}
		for (const node of descendants(identity)) {
			if (node.name === 'NazwaFirmy' && node.text) entity.name ??= node.text
			// the 2018 schemas hold one or the other as a child of a single "numer w rejestrze" field
			else if (node.name === 'NIP' && node.text) entity.nip ??= node.text
			else if (node.name === 'KRS' && node.text) entity.krs ??= node.text
		}
		break
	}
	return entity
}

/** Reads an e-sprawozdanie finansowe into sections and rows, with the official label of every position. */
export function parseStatement(input: string | Uint8Array, options: ParseOptions = {}): Statement {
	let doc: XmlNode
	try {
		doc = parseXml(typeof input === 'string' ? input : decodeXml(input))
	} catch {
		throw new UnsupportedStatementError('not_a_statement', 'Plik nie jest poprawnym dokumentem XML.')
	}
	const root = locate(doc)
	const rootName = baseName(root.name)
	const header = child(root, 'Naglowek')
	const formCode = header && child(header, 'KodSprawozdania')
	const code = formCode?.attrs.kodSystemowy ?? null
	const schemaVersion = formCode?.attrs.wersjaSchemy ?? null
	const generation = generationOf(root, rootName, code, schemaVersion)
	const rootType = ROOTS[generation]?.[rootName]?.t ?? rootName
	const symbol = code?.split(' ')[0]
	return {
		root: rootName,
		family: FAMILIES[rootName]!,
		code,
		schemaVersion,
		generation,
		variant: header ? text(header, 'WariantSprawozdania') : null,
		unit: (symbol ? symbol.endsWith('T') : root.name.endsWith('WTys')) ? 'thousands' : 'PLN',
		periodStart: header ? text(header, 'OkresOd') : null,
		periodEnd: header ? text(header, 'OkresDo') : null,
		preparedDate: header ? text(header, 'DataSporzadzenia') : null,
		entity: entityOf(root, rootType),
		sections: buildSections(root, rootType, options.includeFiles ?? false),
	}
}
