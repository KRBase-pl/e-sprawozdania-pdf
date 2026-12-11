import { XMLParser } from 'fast-xml-parser'

export interface XmlNode {
	name: string
	attrs: Record<string, string>
	children: XmlNode[]
	text: string
}

type Raw = Record<string, unknown>

function build(items: Raw[], parent: XmlNode): void {
	for (const item of items) {
		for (const key of Object.keys(item)) {
			if (key === ':@') continue
			if (key === '#text') {
				parent.text += String(item[key])
			} else if (!key.startsWith('?') && !key.startsWith('!')) {
				const node: XmlNode = { name: key, attrs: (item[':@'] as Record<string, string>) ?? {}, children: [], text: '' }
				build(item[key] as Raw[], node)
				parent.children.push(node)
			}
		}
	}
}

/** Element tree in document order. `stripPrefixes` drops namespace prefixes from element and attribute names. */
export function parseXml(xml: string, stripPrefixes = true): XmlNode {
	const parser = new XMLParser({
		preserveOrder: true,
		ignoreAttributes: false,
		attributeNamePrefix: '',
		removeNSPrefix: stripPrefixes,
		parseTagValue: false,
		parseAttributeValue: false,
		trimValues: true,
		// the default caps count expanded entities, and a long policy text is full of &amp; and &quot;
		processEntities: { enabled: true, maxTotalExpansions: Infinity, maxExpandedLength: Infinity },
	})
	const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' }
	build(parser.parse(xml) as Raw[], root)
	return root
}

export function child(node: XmlNode, name: string): XmlNode | undefined {
	return node.children.find((c) => c.name === name)
}

export function* descendants(node: XmlNode): Generator<XmlNode> {
	for (const c of node.children) {
		yield c
		yield* descendants(c)
	}
}

const DECODERS: Record<string, string> = { 'iso-8859-2': 'iso-8859-2', 'windows-1250': 'windows-1250', 'utf-16': 'utf-16le' }

/** Bytes to text, honouring a BOM or the encoding named in the XML declaration. */
export function decodeXml(data: Uint8Array): string {
	if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
	if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
	const head = new TextDecoder('latin1').decode(data.subarray(0, 200))
	const declared = /<\?xml[^>]*encoding=["']([^"']+)["']/i.exec(head)?.[1]?.toLowerCase()
	return new TextDecoder(DECODERS[declared ?? ''] ?? 'utf-8').decode(data)
}
