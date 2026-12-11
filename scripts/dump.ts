// Dev aid: prints a parsed statement as indented text. `bun scripts/dump.ts samples/x.xml [section kind]`
import { readFileSync } from 'node:fs'

import { parseStatement } from '../src/parse'

const [file, only] = process.argv.slice(2)
const s = parseStatement(new Uint8Array(readFileSync(file!)))
for (const section of s.sections) {
	if (only && section.kind !== only) continue
	console.log(`\n## ${section.title} [${section.id}]`)
	for (const row of section.rows) {
		const pad = '  '.repeat('depth' in row ? row.depth : 0)
		if (row.type === 'amount') console.log(`${pad}${row.code ?? '·'} | ${row.label.slice(0, 70)}${row.custom ? ' (własna)' : ''} | ${row.current} | ${row.previous} | ${row.restated}`)
		else if (row.type === 'group') console.log(`${pad}[${row.label.slice(0, 90)}]`)
		else if (row.type === 'field') console.log(`${pad}${row.label.slice(0, 70)}: ${row.value.slice(0, 80).replace(/\n/g, '⏎')}`)
		else if (row.type === 'tax') console.log(`${pad}${row.label.slice(0, 60)}${row.custom ? ' (własna)' : ''} | ${row.current.join(' ; ')} | ${row.previous.join(' ; ')} | ${row.legalBasis ?? ''}`)
		else console.log(`${pad}NOTE ${row.text.slice(0, 80)} | ${row.file ? `${row.file.name} (${row.file.size} B)` : ''}`)
	}
}
