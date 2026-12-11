# @krbase/e-sprawozdania-pdf

[![npm](https://img.shields.io/npm/v/@krbase/e-sprawozdania-pdf)](https://www.npmjs.com/package/@krbase/e-sprawozdania-pdf)

Reads a Polish **e-sprawozdanie finansowe** (the XML structures of the Ministry of Finance) and turns it into a
readable PDF, or into plain data you can draw yourself. Made by [KRBase](https://krbase.pl).

Every position is labelled with the text of the official schema, and amounts are the values of the file, untouched.

## Use

```ts
import { parseStatement, renderPdf, xmlToPdf } from '@krbase/e-sprawozdania-pdf'

const pdf = await xmlToPdf(xml) // string or Uint8Array in, Uint8Array out

const statement = parseStatement(xml)
statement.entity // { name, nip, krs }
statement.sections // info, balance, income, equity, cashflow, notes, tax
const samePdf = await renderPdf(statement)
```

The parser alone, without the PDF renderer and its weight:

```ts
import { parseStatement } from '@krbase/e-sprawozdania-pdf/parse'
```

Both entry points are self-contained ES modules with no runtime dependencies. They run in the browser, on Node and on
Bun. On recent Node versions the first import of the PDF renderer logs one `localStorage is not available` warning; it
comes from a browser polyfill inside `pdfmake` and is harmless.

## What it reads

| Family | Root element | Annex |
| --- | --- | --- |
| Jednostka inna | `JednostkaInna` | zał. nr 1 |
| Jednostka mała | `JednostkaMala` | zał. nr 5 |
| Jednostka mikro | `JednostkaMikro` | zał. nr 4 |
| Organizacja pozarządowa | `JednostkaOp` | zał. nr 6 |

In złoty and in thousands, in schema versions 1-0, 1-2, 1-3 and the 2026 generation (`(2)` forms, wrapped in a
`Dokument` envelope). A file whose statement sits base64-encoded inside a signature is unwrapped.

Statements in the other Ministry schemas are recognised by their root element and refused with
`UnsupportedStatementError`, `reason: 'unsupported_family'` and a `family`:

| `family` | Root elements |
| --- | --- |
| `bank` | `Bank` |
| `ubezpieczenia` | `ZakladUbezpieczen` |
| `dom_maklerski` | `DomMaklerski` |
| `asi` | `ASI` |
| `skok` | `SKOK`, `MSKOK` |
| `fundusz` | `FunduszInwestycyjny`, `FunduszInwestycyjnyPolaczony`, `FunduszInwestycyjnyPolaczonySubfundusze` |
| `skonsolidowane` | `SkonsolidowanaJednostkaInna`, `SkonsolidowanyZakladUbezpieczen`, `SkonsolidowanyDomMaklerski` |
| `emitent` | `JednostkaEmitent` |
| `inna_organizacja` | `OrganizacjaInna` |

Anything else fails with `reason: 'not_a_statement'`. The error's `message` is a sentence in Polish that can be shown
to the user.

## The result

`parseStatement` returns a `Statement`: the header, the entity, and `sections` of rows in file order.

| Row | Holds |
| --- | --- |
| `amount` | a position: `code` (`A.II.1`), `label`, `depth`, `current`, `previous`, `restated`; `custom` on the filer's own detail rows |
| `group` | a heading over the rows below it |
| `field` | a label and a value of the introduction (dates as `dd.mm.yyyy`, yes/no as `TAK`/`NIE`) |
| `tax` | a line of the income tax reconciliation: total, capital gains and other sources, for both years |
| `note` | a description and its attached file (`name`, `size`; the content only with `includeFiles: true`) |

Amounts are strings exactly as filed (`"439519.71"`, `"1350"`). `formatAmount` regroups the digits for display without
converting to a number.

## Personal data

A signed statement carries its signers' names and PESEL numbers in the signature blocks. The parser skips those blocks
entirely; nothing from them reaches the result or the PDF.

For the same reason this repository holds no real filings. `test/fixtures` is invented data. To try real files, put
them in `samples/` (ignored by git) and run `bun run samples`, which writes PDFs to `out/`.

## Labels

`src/labels.json` is generated from the XSDs in `schemas/` by `bun run labels`. It stores, per schema generation, the
`<documentation>` text of every element, as a graph of types so that a structure shared between families is kept once.
Generations are kept apart because the introduction was renumbered between them: `P_1B` is the address until 2025 and
the legal form from 2026, and the 2018 schemas hold NIP and KRS in a single field.

A file is read with the labels of the generation its structure fits best (`statement.generation`). The version stamp
in the header only breaks a tie: filing software has written `1-0E` for more than one generation.

To add a schema generation or a family: drop its XSDs into `schemas/<generation>/`, list the generation or root in
`scripts/gen-labels.ts`, and run `bun run labels`.

## Development

```bash
bun install
bun run check && bun test
bun run build     # dist/
bun run samples   # samples/*.xml → out/*.pdf
```

## Licence

MIT. The schemas in `schemas/` are published by the Polish Ministry of Finance.
