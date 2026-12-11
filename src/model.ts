export type Family = 'inna' | 'mala' | 'mikro' | 'op'

export type SectionKind = 'info' | 'balance' | 'income' | 'equity' | 'cashflow' | 'notes' | 'tax' | 'other'

/** A heading over the rows that follow it, e.g. "Dane identyfikujące jednostkę" or the profit and loss variant. */
export interface GroupRow {
	type: 'group'
	/** Position number of a statement part that has no amounts of its own, e.g. `A` over the operating cash flows. */
	code?: string
	label: string
	depth: number
}

export interface FieldRow {
	type: 'field'
	label: string
	value: string
	depth: number
}

/** One position of a statement. Amounts are the strings from the file, untouched: `"439519.71"`. */
export interface AmountRow {
	type: 'amount'
	/** Position number derived from the element name, e.g. `A.II.1`. Absent on "w tym" lines and the filer's own rows. */
	code?: string
	label: string
	depth: number
	current: string | null
	previous: string | null
	/** Przekształcone dane porównawcze za poprzedni rok obrotowy. */
	restated: string | null
	/** A detail row added by the filer (pozycja uszczegóławiająca), not a position of the official layout. */
	custom?: true
}

/** Total, from capital gains, from other sources. */
export type TaxAmounts = [string | null, string | null, string | null]

export interface TaxRow {
	type: 'tax'
	label: string
	depth: number
	current: TaxAmounts
	previous: TaxAmounts
	legalBasis?: string
	custom?: true
}

export interface Attachment {
	name: string
	/** Size of the decoded file in bytes. */
	size: number
	/** Base64 content, present only when parsing with `includeFiles`. */
	data?: string
}

export interface NoteRow {
	type: 'note'
	text: string
	file?: Attachment
}

export type Row = GroupRow | FieldRow | AmountRow | TaxRow | NoteRow

export interface Section {
	/** Element name in the file, e.g. `BilansJednostkaMikro`. */
	id: string
	kind: SectionKind
	title: string
	rows: Row[]
}

export interface Statement {
	/** Root element without the unit suffix, e.g. `JednostkaMikro`. */
	root: string
	family: Family
	/** `kodSystemowy` of the form, e.g. `SFJMIZ (1)`. */
	code: string | null
	schemaVersion: string | null
	/** Schema set the labels were taken from: `1.0`, `1.2`, `1.3` or `2.0E`. Chosen by the file's structure. */
	generation: string
	variant: string | null
	unit: 'PLN' | 'thousands'
	periodStart: string | null
	periodEnd: string | null
	preparedDate: string | null
	entity: { name: string | null; nip: string | null; krs: string | null }
	sections: Section[]
}

/**
 * - `unsupported_family` – a statement in a Ministry schema this package has no layout for yet
 * - `not_a_statement` – no statement in a Ministry schema in the file
 */
export type UnsupportedReason = 'not_a_statement' | 'unsupported_family'

export class UnsupportedStatementError extends Error {
	constructor(
		readonly reason: UnsupportedReason,
		message: string,
		/** For `unsupported_family`, which one: `bank`, `ubezpieczenia`, `dom_maklerski`, `asi`, `skok`, `fundusz`, `skonsolidowane`, `emitent`, `inna_organizacja`. */
		readonly family?: string,
	) {
		super(message)
		this.name = 'UnsupportedStatementError'
	}
}
