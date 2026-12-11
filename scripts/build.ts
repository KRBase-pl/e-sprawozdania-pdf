// Builds dist/: two self-contained ES modules and their types.
//   index.js – parser and PDF renderer, with pdfmake, its Roboto fonts and the XML parser inlined
//   parse.js – the parser alone, for callers that draw the statement themselves and do not want pdfmake's weight
import { $ } from 'bun'
import { cpSync, readdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')

process.chdir(root)
rmSync('dist', { recursive: true, force: true })

// the browser target keeps Node built-ins out, so one file serves a browser bundler, Node and Bun alike
const result = await Bun.build({
	entrypoints: ['src/index.ts', 'src/parse.ts'],
	outdir: 'dist',
	target: 'browser',
	format: 'esm',
	minify: true,
})

if (!result.success) {
	console.error(result.logs)
	process.exit(1)
}

await $`bunx tsc --noEmit false --declaration --emitDeclarationOnly --rootDir . --outDir .types -p tsconfig.build.json`
for (const file of readdirSync('.types/src')) cpSync(`.types/src/${file}`, `dist/${file}`)
rmSync('.types', { recursive: true })

for (const output of result.outputs) console.log(`${output.path.replace(`${root}/`, '')}: ${(output.size / 1024).toFixed(0)} KB`)
