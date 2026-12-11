const NBSP = ' '

/**
 * `"439519.71"` → `"439 519,71"`. The digits are regrouped as text, so nothing is rounded. A file may hold `1350` or
 * `1022.5` for a złoty amount; `decimals` pads those to grosze, the way the statement is read.
 */
export function formatAmount(raw: string | null, decimals = 0): string {
	if (raw === null) return '—'
	const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw.trim())
	if (!match) return raw
	const whole = match[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)
	const fraction = (match[3] ?? '').padEnd(decimals, '0')
	return `${match[1]}${whole}${fraction ? `,${fraction}` : ''}`
}

export function isZero(raw: string | null): boolean {
	return raw !== null && /^-?0+(\.0+)?$/.test(raw.trim())
}

/** `"2025-12-31"` → `"31.12.2025"`; anything else is returned as it is. */
export function formatDate(iso: string | null): string {
	const match = iso && /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
	return match ? `${match[3]}.${match[2]}.${match[1]}` : (iso ?? '—')
}

export function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
	return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
}
