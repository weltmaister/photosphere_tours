import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nextVersion, prepareRelease } from '../tools/release-prepare.mjs'

describe('nextVersion', () => {
	it('raises the patch or the minor part', () => {
		expect(nextVersion('0.6.4', 'patch')).toBe('0.6.5')
		expect(nextVersion('0.6.4', 'minor')).toBe('0.7.0')
	})

	it('refuses what is not a version or a known step', () => {
		expect(() => nextVersion('0.6', 'patch')).toThrow()
		expect(() => nextVersion('0.6.4', 'major')).toThrow()
	})
})

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), 'release-'))
	mkdirSync(join(dir, 'appinfo'))
	writeFileSync(join(dir, 'package.json'), '{\n  "name": "x",\n  "version": "0.6.4",\n  "dependencies": { "a": "1.0.0" }\n}\n')
	writeFileSync(join(dir, 'package-lock.json'), '{\n  "name": "x",\n  "version": "0.6.4",\n  "packages": {\n    "": {\n      "name": "x",\n      "version": "0.6.4"\n    },\n    "node_modules/a": {\n      "version": "1.0.0"\n    }\n  }\n}\n')
	writeFileSync(join(dir, 'appinfo', 'info.xml'), '<info>\n  <version>0.6.4</version>\n</info>\n')
	writeFileSync(join(dir, 'CHANGELOG.md'), '# Changelog\n\nIntro.\n\n## 0.6.4 – 2026-12-09\n\n### Security\n- old\n')
	writeFileSync(join(dir, 'CHANGELOG.de.md'), '# Änderungen\n\nEinleitung.\n\n## 0.6.4 – 2026-12-09\n\n### Sicherheit\n- alt\n')
	return dir
}

describe('prepareRelease', () => {
	const options = { bump: 'patch', kind: 'Security', en: 'New thing.', de: 'Neue Sache.', date: '2027-01-02' }

	it('sets the version everywhere and leaves the rest of the files alone', () => {
		const dir = fixture()
		expect(prepareRelease(dir, options)).toBe('0.6.5')
		expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe('{\n  "name": "x",\n  "version": "0.6.5",\n  "dependencies": { "a": "1.0.0" }\n}\n')
		const lock = readFileSync(join(dir, 'package-lock.json'), 'utf8')
		expect(lock.match(/"version": "0\.6\.5"/g)).toHaveLength(2)
		expect(lock).toContain('"node_modules/a": {\n      "version": "1.0.0"')
		expect(readFileSync(join(dir, 'appinfo', 'info.xml'), 'utf8')).toContain('<version>0.6.5</version>')
	})

	it('puts the new entry above the newest one, in both languages', () => {
		const dir = fixture()
		prepareRelease(dir, options)
		expect(readFileSync(join(dir, 'CHANGELOG.md'), 'utf8')).toBe('# Changelog\n\nIntro.\n\n## 0.6.5 – 2027-01-02\n\n### Security\n- New thing.\n\n## 0.6.4 – 2026-12-09\n\n### Security\n- old\n')
		expect(readFileSync(join(dir, 'CHANGELOG.de.md'), 'utf8')).toBe('# Änderungen\n\nEinleitung.\n\n## 0.6.5 – 2027-01-02\n\n### Sicherheit\n- Neue Sache.\n\n## 0.6.4 – 2026-12-09\n\n### Sicherheit\n- alt\n')
	})

	it('changes nothing when the versions of the files disagree', () => {
		const dir = fixture()
		writeFileSync(join(dir, 'appinfo', 'info.xml'), '<info>\n  <version>0.6.3</version>\n</info>\n')
		expect(() => prepareRelease(dir, options)).toThrow(/0\.6\.3/)
		expect(readFileSync(join(dir, 'package.json'), 'utf8')).toContain('"version": "0.6.4"')
	})

	it('refuses an empty entry or an unknown kind', () => {
		expect(() => prepareRelease(fixture(), { ...options, en: ' ' })).toThrow()
		expect(() => prepareRelease(fixture(), { ...options, kind: 'Other' })).toThrow()
	})
})
