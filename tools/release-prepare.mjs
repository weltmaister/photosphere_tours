#!/usr/bin/env node
/**
 * Photosphere Tours
 *
 * This file is licensed under the Affero General Public License version 3 or
 * later. See the COPYING file.
 *
 * Prepares a release: raises the version in package.json, package-lock.json and
 * appinfo/info.xml and puts one entry on top of CHANGELOG.md and CHANGELOG.de.md.
 * Used by .github/workflows/release.yml.
 *
 *   node tools/release-prepare.mjs <patch|minor> <Security|Fixed|Added|Changed> "<English>" "<Deutsch>"
 *
 * Prints the new version.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// heading of the entry in the English and in the German changelog
const KINDS = {
	Security: 'Sicherheit',
	Fixed: 'Behoben',
	Added: 'Neu',
	Changed: 'Geändert',
}

export function nextVersion(version, bump) {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
	if (!match) {
		throw new Error(`"${version}" is not a version like 1.2.3`)
	}
	const [major, minor, patch] = match.slice(1).map(Number)
	if (bump === 'patch') {
		return `${major}.${minor}.${patch + 1}`
	}
	if (bump === 'minor') {
		return `${major}.${minor + 1}.0`
	}
	throw new Error(`Unknown step "${bump}", use patch or minor`)
}

/** Replace the first `pattern` match (its first group is the version); the rest of the text stays. */
function setVersion(text, pattern, version) {
	return text.replace(pattern, (whole, current) => whole.replace(current, version))
}

function addEntry(text, version, date, heading, note) {
	const entry = `## ${version} – ${date}\n\n### ${heading}\n- ${note.trim()}\n\n`
	const first = text.search(/^## /m)
	if (first < 0) {
		throw new Error('The changelog has no version heading to put the entry above')
	}
	return text.slice(0, first) + entry + text.slice(first)
}

/**
 * @param {string} root the project folder
 * @param {{ bump: string, kind: string, en: string, de: string, date?: string }} options
 * @return {string} the new version
 */
export function prepareRelease(root, { bump, kind, en, de, date = new Date().toISOString().slice(0, 10) }) {
	if (!KINDS[kind]) {
		throw new Error(`Unknown kind "${kind}", use ${Object.keys(KINDS).join(', ')}`)
	}
	if (!en?.trim() || !de?.trim()) {
		throw new Error('Both changelog entries (English and German) are needed')
	}

	const read = (file) => readFileSync(join(root, file), 'utf8')
	const pkg = read('package.json')
	const lock = read('package-lock.json')
	const info = read('appinfo/info.xml')
	const forms = {
		'package.json': /"version": "([^"]*)"/,
		'package-lock.json': /"version": "([^"]*)"/,
		'appinfo/info.xml': /<version>([^<]*)<\/version>/,
	}
	const current = {
		'package.json': forms['package.json'].exec(pkg)?.[1],
		'package-lock.json': forms['package-lock.json'].exec(lock)?.[1],
		'appinfo/info.xml': forms['appinfo/info.xml'].exec(info)?.[1],
	}
	const version = current['package.json']
	for (const [file, found] of Object.entries(current)) {
		if (found !== version) {
			throw new Error(`${file} says ${found}, package.json says ${version}: fix that first`)
		}
	}

	const next = nextVersion(version, bump)
	const write = (file, text) => writeFileSync(join(root, file), text)
	write('package.json', setVersion(pkg, forms['package.json'], next))
	// the lock file names the version twice: at the top and for the root package
	let lockText = setVersion(lock, /"version": "([^"]*)"/, next)
	lockText = lockText.replace(/("packages": \{\s*"": \{[^}]*?"version": ")([^"]*)(")/, `$1${next}$3`)
	write('package-lock.json', lockText)
	write('appinfo/info.xml', setVersion(info, forms['appinfo/info.xml'], next))
	write('CHANGELOG.md', addEntry(read('CHANGELOG.md'), next, date, kind, en))
	write('CHANGELOG.de.md', addEntry(read('CHANGELOG.de.md'), next, date, KINDS[kind], de))
	return next
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [bump, kind, en, de] = process.argv.slice(2)
	try {
		console.log(prepareRelease(process.cwd(), { bump, kind, en, de }))
	} catch (e) {
		console.error(e.message)
		process.exit(1)
	}
}
