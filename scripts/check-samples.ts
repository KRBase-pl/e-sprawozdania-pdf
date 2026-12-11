// Dev check: parses every file in samples/ and reports sections, row counts and labels that fell back to element names.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { parseStatement } from '../src/parse'

const dir = resolve(import.meta.dir, '..', 'samples')
for (const name of readdirSync(dir).filter((f) => f.endsWith('.xml')).sort()) {
	try {
		const started = performance.now()
		const s = parseStatement(new Uint8Array(readFileSync(join(dir, name))))
		const ms = (performance.now() - started).toFixed(0)
		const raw = new Set<string>()
		for (const section of s.sections) {
			for (const row of section.rows) {
				if ('label' in row && /^[A-Z][A-Za-z]*[a-z][A-Z]|^P \d|^[A-Z] ?[IVX0-9 ]*$/.test(row.label) && !row.label.includes(' ')) raw.add(row.label)
			}
		}
		console.log(`${name}: ${s.family} ${s.code} v${s.schemaVersion} → labels ${s.generation} ${s.unit} ${s.periodEnd} | ${s.entity.name?.slice(0, 30)} nip=${s.entity.nip} krs=${s.entity.krs} | ${ms}ms`)
		console.log(`   ${s.sections.map((x) => `${x.kind}:${x.rows.length}`).join(' ')}${raw.size ? `  UNLABELED: ${[...raw].join(',')}` : ''}`)
	} catch (error) {
		console.log(`${name}: ERROR ${(error as Error).message}`)
	}
}
