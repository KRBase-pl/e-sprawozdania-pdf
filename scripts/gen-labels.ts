// Reads the Ministry of Finance XSDs in schemas/ and writes src/labels.json: the official <documentation> label of
// every element a statement can contain. Run after adding a schema generation: `bun run labels`.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { type XmlNode, descendants, parseXml } from '../src/xml'

const ROOT = resolve(import.meta.dir, '..')
// a file is read with the labels of its own generation; see `generationOf` in src/parse.ts
const GENERATIONS = ['1.0', '1.2', '1.3', '2.0E']
// 1.0 and 1.2 were published under the same namespaces, so their declarations must not be looked up in one table.
// 1.3 has namespaces of its own but still imports the shared 1.2 types, and so shares a table with it.
const scopeOf = (generation: string) => (generation === '1.0' ? '1.0' : '')
const ROOTS = ['JednostkaInna', 'JednostkaMala', 'JednostkaMikro', 'JednostkaOp']
// amounts are read by position, and the filer's own detail rows carry their label in the file
const SKIPPED = new Set(['KwotaA', 'KwotaB', 'KwotaB1', 'KwotaC'])

interface SchemaFile {
	path: string
	scope: string
	root: XmlNode
	ns: Record<string, string>
	tns: string
}
interface Decl {
	node: XmlNode
	file: SchemaFile
}

const local = (name: string) => name.slice(name.indexOf(':') + 1)

const elements = new Map<string, Decl>()
const types = new Map<string, Decl>()
const files: SchemaFile[] = []

for (const generation of GENERATIONS) {
	const dir = join(ROOT, 'schemas', generation)
	for (const name of readdirSync(dir).sort()) {
		const root = parseXml(readFileSync(join(dir, name), 'utf8'), false).children.find((c) => local(c.name) === 'schema')
		if (!root) continue
		const ns: Record<string, string> = {}
		for (const [attr, value] of Object.entries(root.attrs)) {
			if (attr === 'xmlns') ns[''] = value
			else if (attr.startsWith('xmlns:')) ns[attr.slice(6)] = value
		}
		const scope = scopeOf(generation)
		const file: SchemaFile = { path: `${generation}/${name}`, scope, root, ns, tns: root.attrs.targetNamespace ?? '' }
		files.push(file)
		for (const node of root.children) {
			const kind = local(node.name)
			const declared = node.attrs.name
			if (!declared) continue
			const key = `${scope}|${file.tns}|${declared}`
			if (kind === 'element') elements.set(key, { node, file })
			else if (kind === 'complexType' || kind === 'simpleType') types.set(key, { node, file })
		}
	}
}

function lookup(table: Map<string, Decl>, qname: string, file: SchemaFile): Decl | undefined {
	const colon = qname.indexOf(':')
	const prefix = colon < 0 ? '' : qname.slice(0, colon)
	return table.get(`${file.scope}|${file.ns[prefix] ?? ''}|${local(qname)}`)
}

function documentation(node: XmlNode): string | undefined {
	const annotation = node.children.find((c) => local(c.name) === 'annotation')
	const text = annotation?.children.find((c) => local(c.name) === 'documentation')?.text
	const clean = text?.replace(/\s+/g, ' ').trim()
	return clean || undefined
}

/** Element declarations of a content model in document order, inherited ones first, not crossing into nested elements. */
function childDecls(decl: Decl): Decl[] {
	const out: Decl[] = []
	for (const node of decl.node.children) {
		const kind = local(node.name)
		if (kind === 'annotation' || kind === 'attribute') continue
		if (kind === 'element') {
			out.push({ node, file: decl.file })
			continue
		}
		if ((kind === 'extension' || kind === 'restriction') && node.attrs.base) {
			const base = lookup(types, node.attrs.base, decl.file)
			if (base) out.push(...childDecls(base))
		}
		out.push(...childDecls({ node, file: decl.file }))
	}
	return out
}

function contentType(decl: Decl): Decl | undefined {
	if (decl.node.attrs.type) return lookup(types, decl.node.attrs.type, decl.file)
	const inline = decl.node.children.find((c) => local(c.name) === 'complexType')
	return inline && { node: inline, file: decl.file }
}

function resolved(decl: Decl): Decl | undefined {
	return decl.node.attrs.ref ? lookup(elements, decl.node.attrs.ref, decl.file) : decl
}

function labelOf(decl: Decl): string | undefined {
	const own = documentation(decl.node)
	if (own) return own
	const type = contentType(decl)
	const inherited = type && documentation(type.node)
	// a type's documentation often describes the type ("Typ znakowy ograniczony do…"), which is no label for a field
	return inherited && !/^(Typ|Struktura|Zakres dat|Informacje opisujące)\b/.test(inherited) ? inherited : undefined
}

/** A named type is shared by every element that uses it, and the "w tysiącach" twin of a type has the same children. */
const normalised = (typeName: string) => typeName.replace(/W?(Tys(iacach)?|Zlotych)$/, '')

interface Def {
	/** label */
	l?: string
	/** key of the element's type in `types`, when it has child elements */
	t?: string
	/** yes/no field: `b` holds true/false, `c` the 2026 generation's choice codes (1 – tak, 2 – nie) */
	k?: 'b' | 'c'
	/** key in `enums`: the field holds a code from a documented list, e.g. the legal form */
	e?: string
}

const enums: Record<string, Record<string, string>> = {}

/** Registers the documented values of an element's simple type, e.g. 17 → spółka z ograniczoną odpowiedzialnością. */
function codeList(decl: Decl): boolean {
	const type = decl.node.attrs.type ? lookup(types, decl.node.attrs.type, decl.file) : undefined
	if (!type || local(type.node.name) !== 'simpleType') return false
	const values: Record<string, string> = {}
	for (const node of descendants(type.node)) {
		const label = local(node.name) === 'enumeration' ? documentation(node) : undefined
		if (label && node.attrs.value) values[node.attrs.value] = label.replace(/\s*\(kod \w+\)$/, '')
	}
	if (Object.keys(values).length === 0) return false
	enums[local(decl.node.attrs.type!)] = values
	return true
}

type Graph = Record<string, Record<string, Def>>

// rebuilt for each generation: the element P_1B is the address in one generation and the legal form in the next
let graph: Graph = {}
let visited = new Set<XmlNode>()

function typeOf(decl: Decl, parentKey: string, name: string): { key: string; type: Decl } | undefined {
	const type = contentType(decl)
	if (!type || local(type.node.name) !== 'complexType') return undefined
	const named = type.node.attrs.name
	return { key: named ? normalised(named) : `${parentKey}/${name}`, type }
}

function emit(key: string, type: Decl): void {
	if (visited.has(type.node)) return
	visited.add(type.node)
	const entry = (graph[key] ??= {})
	for (const raw of childDecls(type)) {
		const childDecl = resolved(raw)
		const name = childDecl?.node.attrs.name
		if (!childDecl || !name || SKIPPED.has(name) || name.startsWith('PozycjaUszczegolawiajaca')) continue
		const def = (entry[name] ??= {})
		const label = labelOf(childDecl)
		if (label) def.l = label
		const simple = childDecl.node.attrs.type && local(childDecl.node.attrs.type)
		if (simple === 'boolean') def.k = 'b'
		else if (simple === 'TWybor1' || simple === 'TWybor1_2') def.k = 'c'
		else if (simple && codeList(childDecl)) def.e = simple
		const sub = typeOf(childDecl, key, name)
		if (sub) {
			def.t = sub.key
			emit(sub.key, sub.type)
		}
	}
}

const roots: Record<string, Record<string, Def>> = {}
// one entry per distinct definition: a type that is the same in every generation (a balance sheet) is stored once,
// one that changed gets a second entry named `<type>@<generation>`
const pooled: Graph = {}
const pool = new Map<string, string>()

function intern(generation: string, key: string, memo: Map<string, string>, active: Set<string>): string {
	const known = memo.get(key)
	if (known) return known
	if (active.has(key)) return `~${key}`
	active.add(key)
	const entry: Record<string, Def> = {}
	for (const [name, def] of Object.entries(graph[key]!)) {
		const { t, ...rest } = def
		// a type whose only children were skipped (a plain amount position) needs no entry
		const child = t && Object.keys(graph[t] ?? {}).length > 0 ? intern(generation, t, memo, active) : undefined
		entry[name] = child ? { ...rest, t: child } : rest
	}
	active.delete(key)
	const canonical = `${key}|${JSON.stringify(entry)}`
	let id = pool.get(canonical)
	if (!id) {
		id = key in pooled ? `${key}@${generation}` : key
		pool.set(canonical, id)
		pooled[id] = entry
	}
	memo.set(key, id)
	return id
}

for (const generation of GENERATIONS) {
	graph = {}
	visited = new Set()
	const found: Record<string, Def> = {}
	for (const file of files) {
		if (!file.path.startsWith(`${generation}/`) || !/W(Zlotych|Tysiacach)\(/.test(file.path)) continue
		for (const node of descendants(file.root)) {
			const rootName = node.attrs.name?.replace(/WTys$/, '')
			if (local(node.name) !== 'element' || !rootName || !ROOTS.includes(rootName)) continue
			const sub = typeOf({ node, file }, '', rootName)
			if (!sub) continue
			found[rootName] = { l: documentation(node) ?? found[rootName]?.l, t: rootName }
			emit(rootName, sub.type)
		}
	}
	const memo = new Map<string, string>()
	roots[generation] = {}
	for (const [rootName, def] of Object.entries(found)) {
		roots[generation]![rootName] = { ...def, t: intern(generation, rootName, memo, new Set()) }
	}
}

// the one recursive type (a tax item holding sub-items of its own kind) points back at itself
for (const [id, entry] of Object.entries(pooled)) {
	for (const def of Object.values(entry)) {
		if (def.t?.startsWith('~')) def.t = id.split('@')[0] === def.t.slice(1) ? id : def.t.slice(1)
	}
}

const sortedGraph = Object.fromEntries(Object.entries(pooled).sort(([a], [b]) => a.localeCompare(b)))
const output = { roots, enums, types: sortedGraph }
const target = join(ROOT, 'src', 'labels.json')
writeFileSync(target, `${JSON.stringify(output, null, '\t')}\n`)

const count = Object.values(sortedGraph).reduce((sum, entry) => sum + Object.keys(entry).length, 0)
for (const [generation, found] of Object.entries(roots)) console.log(`${generation}: ${Object.keys(found).join(', ')}`)
console.log(`${Object.keys(sortedGraph).length} types, ${count} elements`)
console.log(`wrote ${target} (${(JSON.stringify(output).length / 1024).toFixed(0)} KB minified)`)
