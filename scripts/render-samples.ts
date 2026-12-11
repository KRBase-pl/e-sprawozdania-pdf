// Dev aid: renders every XML in samples/ to out/. Both folders are ignored by git – sample files are real filings
// and carry their signers' personal data.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { parseStatement, renderPdf } from '../src/index'

const root = resolve(import.meta.dir, '..')
// bun scripts/render-samples.ts [file name part] [section kinds, e.g. tax,equity]
const only = process.argv[2]
const kinds = process.argv[3]?.split(',')
mkdirSync(join(root, 'out'), { recursive: true })

for (const name of readdirSync(join(root, 'samples')).filter((f) => f.endsWith('.xml')).sort()) {
	if (only && !name.includes(only)) continue
	try {
		const started = performance.now()
		const statement = parseStatement(new Uint8Array(readFileSync(join(root, 'samples', name))))
		if (kinds) statement.sections = statement.sections.filter((section) => kinds.includes(section.kind))
		const pdf = await renderPdf(statement)
		writeFileSync(join(root, 'out', name.replace(/\.xml$/, kinds ? `.${kinds.join('-')}.pdf` : '.pdf')), pdf)
		console.log(`${name}: ${(pdf.length / 1024).toFixed(0)} KB, ${(performance.now() - started).toFixed(0)} ms`)
	} catch (error) {
		console.log(`${name}: ERROR ${(error as Error).stack}`)
	}
}
