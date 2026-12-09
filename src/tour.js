/**
 * Photosphere Tours
 *
 * This file is licensed under the Affero General Public License version 3 or
 * later. See the COPYING file.
 *
 * Pure tour logic without DOM or Nextcloud dependencies.
 *
 * A tour is one file `360-Rundgang.json` in a folder of panoramas:
 *
 *   { version: 1, title, plan, location?, spots: [{ name, x, y, captures: [{ file, date, yaw, markers? }] }] }
 *
 * `plan` and `file` are relative to that folder, `x`/`y` are normalised plan
 * coordinates (0–1, origin top left), `date` is local time `YYYY-MM-DDTHH:MM`.
 * `yaw` is the raw panorama yaw in degrees that looks towards the top of the
 * plan. The viewer turns each panorama by that amount, so view yaw 0 always
 * means "up on the plan" and the view direction survives switching captures.
 * Optional: `location` is `{ lat, lon }` of the building, `markers` on a capture
 * are `{ yaw?, pitch?, text?, file? }`: `yaw` and `pitch` (raw panorama degrees)
 * go together and place the marker in the panorama, or are both left out; a
 * marker needs a `text` or a `file` (a photo, relative like every path).
 * Keys this version does not know are kept on every level when saving.
 */

export { TOUR_FILENAME } from './constants.js'
export const TOUR_VERSION = 1
export const MAX_MARKER_TEXT = 2000

const DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const IMAGE_RE = /\.jpe?g$/i

export class TourError extends Error {
	constructor(problems) {
		const list = Array.isArray(problems) ? problems : [problems]
		super(list.join('\n'))
		this.name = 'TourError'
		this.problems = list
	}
}

const toRad = (d) => d * Math.PI / 180
const toDeg = (r) => r * 180 / Math.PI
const normDeg = (d) => ((d % 360) + 360) % 360

const round5 = (v) => Math.round(v * 1e5) / 1e5

const TOUR_KEYS = ['version', 'title', 'plan', 'location', 'spots']
const SPOT_KEYS = ['name', 'x', 'y', 'captures']
const CAPTURE_KEYS = ['file', 'date', 'yaw', 'markers']
const MARKER_KEYS = ['yaw', 'pitch', 'text', 'file']
const LOCATION_KEYS = ['lat', 'lon']

/**
 * The keys of an object this version does not know, in their order. They are
 * written back unchanged after the known ones, so saving keeps what a newer
 * version or another tool added. Spread, not assigned: "__proto__" stays data.
 */
function unknownKeys(value, known) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return {}
	}
	return Object.fromEntries(Object.entries(value).filter(([key]) => !known.includes(key)))
}

function isInsideFolder(path) {
	return typeof path === 'string'
		&& path !== ''
		&& !path.startsWith('/')
		&& !path.split('/').includes('..')
}

function parseMarker(m, where, problems) {
	const out = {}
	const hasYaw = m?.yaw !== undefined
	const hasPitch = m?.pitch !== undefined
	if (hasYaw !== hasPitch) {
		problems.push(`${where}: "yaw" and "pitch" go together`)
	} else if (hasYaw) {
		if (typeof m.yaw !== 'number' || !Number.isFinite(m.yaw)) {
			problems.push(`${where}: "yaw" must be a number`)
		}
		if (typeof m.pitch !== 'number' || !(m.pitch >= -90 && m.pitch <= 90)) {
			problems.push(`${where}: "pitch" must be a number between -90 and 90`)
		}
		out.yaw = normDeg(Number(m.yaw) || 0)
		out.pitch = Number(m.pitch) || 0
	}
	if (m?.text !== undefined) {
		if (typeof m.text !== 'string') {
			problems.push(`${where}: "text" must be text`)
		} else if (m.text.length > MAX_MARKER_TEXT) {
			problems.push(`${where}: "text" is longer than ${MAX_MARKER_TEXT} characters`)
		} else if (m.text.trim() !== '') {
			out.text = m.text
		}
	}
	if (m?.file !== undefined) {
		if (!isInsideFolder(m.file)) {
			problems.push(`${where}: "file" must be a path inside the tour folder`)
		} else {
			out.file = m.file
		}
	}
	if (out.text === undefined && out.file === undefined) {
		problems.push(`${where}: needs a text or a photo`)
	}
	return { ...out, ...unknownKeys(m, MARKER_KEYS) }
}

/**
 * Validate and normalise tour data. Collects all problems before throwing so
 * a broken file can be fixed in one go. Known keys come first in the documented
 * order; keys this version does not know are kept after them.
 *
 * @param {string|object} input file content or parsed JSON
 * @return {object} the normalised tour
 */
export function parseTour(input) {
	let data = input
	if (typeof input === 'string') {
		try {
			data = JSON.parse(input)
		} catch (e) {
			throw new TourError(`Invalid JSON: ${e.message}`)
		}
	}

	const problems = []
	if (!data || typeof data !== 'object') {
		throw new TourError('The tour must be a JSON object')
	}
	if (data.version !== TOUR_VERSION) {
		problems.push(`Unsupported version ${data.version}, expected ${TOUR_VERSION}`)
	}
	if (typeof data.plan !== 'string' || data.plan.trim() === '') {
		problems.push('"plan" must name the floor plan image')
	}
	if (!Array.isArray(data.spots)) {
		problems.push('"spots" must be a list')
	}

	const spots = (Array.isArray(data.spots) ? data.spots : []).map((spot, i) => {
		const where = `Spot ${i + 1}${spot?.name ? ` (${spot.name})` : ''}`
		for (const axis of ['x', 'y']) {
			const v = spot?.[axis]
			if (typeof v !== 'number' || !(v >= 0 && v <= 1)) {
				problems.push(`${where}: "${axis}" must be a number between 0 and 1`)
			}
		}
		const captures = Array.isArray(spot?.captures) ? spot.captures : []
		if (captures.length === 0) {
			problems.push(`${where}: needs at least one capture`)
		}
		return {
			name: typeof spot?.name === 'string' ? spot.name : '',
			x: spot?.x,
			y: spot?.y,
			captures: captures.map((c, j) => {
				if (!isInsideFolder(c?.file)) {
					problems.push(`${where}, capture ${j + 1}: "file" must be a path inside the tour folder`)
				}
				if (typeof c?.date !== 'string' || !DATE_RE.test(c.date)) {
					problems.push(`${where}, capture ${j + 1}: "date" must look like 2024-08-14T16:02`)
				}
				const yaw = c?.yaw ?? 0
				if (typeof yaw !== 'number' || !Number.isFinite(yaw)) {
					problems.push(`${where}, capture ${j + 1}: "yaw" must be a number`)
				}
				if (c?.markers !== undefined && !Array.isArray(c.markers)) {
					problems.push(`${where}, capture ${j + 1}: "markers" must be a list`)
				}
				const markers = Array.isArray(c?.markers)
					? c.markers.map((m, k) => parseMarker(m, `${where}, capture ${j + 1}, marker ${k + 1}`, problems))
					: []
				return {
					file: c?.file,
					date: c?.date,
					yaw: typeof yaw === 'number' ? normDeg(yaw) : 0,
					...(markers.length > 0 ? { markers } : {}),
					...unknownKeys(c, CAPTURE_KEYS),
				}
			}),
			...unknownKeys(spot, SPOT_KEYS),
		}
	})

	let location
	if (data.location !== undefined) {
		const { lat, lon } = data.location ?? {}
		if (typeof lat !== 'number' || typeof lon !== 'number' || !(lat >= -90 && lat <= 90) || !(lon >= -180 && lon <= 180)) {
			problems.push('"location" must be { "lat": -90…90, "lon": -180…180 }')
		} else {
			location = { lat: round5(lat), lon: round5(lon), ...unknownKeys(data.location, LOCATION_KEYS) }
		}
	}

	if (problems.length > 0) {
		throw new TourError(problems)
	}
	return {
		version: TOUR_VERSION,
		title: typeof data.title === 'string' ? data.title : '',
		plan: data.plan,
		...(location ? { location } : {}),
		spots,
		...unknownKeys(data, TOUR_KEYS),
	}
}

/**
 * Resolve a path relative to a folder, e.g. the plan in a sibling folder.
 *
 * @param {string} dir absolute folder path, e.g. "/Projekt/360/EG"
 * @param {string} relative path relative to dir
 * @return {string} absolute path
 */
export function resolvePath(dir, relative) {
	const parts = dir.split('/').filter(Boolean)
	for (const part of relative.split('/')) {
		if (part === '' || part === '.') {
			continue
		}
		if (part === '..') {
			if (parts.length === 0) {
				throw new TourError(`"${relative}" points outside the shared folder`)
			}
			parts.pop()
		} else {
			parts.push(part)
		}
	}
	return '/' + parts.join('/')
}

/**
 * Whether a path relative to the walkthrough folder climbs above that folder.
 * Such a file is not part of the folder: a share link of the folder cannot
 * reach it.
 *
 * @param {string} relative path relative to the folder
 * @return {boolean}
 */
export function planLeavesFolder(relative) {
	let depth = 0
	for (const part of relative.split('/')) {
		if (part === '' || part === '.') {
			continue
		}
		depth += part === '..' ? -1 : 1
		if (depth < 0) {
			return true
		}
	}
	return false
}

/** Distinct capture days (YYYY-MM-DD), oldest first. */
export function captureDays(tour) {
	const days = new Set()
	for (const spot of tour.spots) {
		for (const c of spot.captures) {
			days.add(c.date.slice(0, 10))
		}
	}
	return [...days].sort()
}

/** Captures of a spot, newest first. */
export function capturesNewestFirst(spot) {
	return [...spot.captures].sort((a, b) => b.date.localeCompare(a.date))
}

/** The spot's earliest capture. */
export function firstCapture(spot) {
	return capturesNewestFirst(spot).at(-1)
}

/**
 * The capture that shows a spot as it was on a given day.
 *
 * @param {object} spot
 * @param {string|null} day YYYY-MM-DD, or null for the newest capture
 * @return {object|null} null if the spot had not been captured by then
 */
export function captureAt(spot, day) {
	const sorted = capturesNewestFirst(spot)
	if (day === null) {
		return sorted[0] ?? null
	}
	return sorted.find(c => c.date.slice(0, 10) <= day) ?? null
}

/**
 * Photo Sphere Viewer sphere correction that puts plan-up at view yaw 0.
 * PSV shows the raw direction r at view yaw r - pan, so pan = yaw.
 */
export function sphereCorrection(capture) {
	return { pan: toRad(capture.yaw), tilt: 0, roll: 0 }
}

/** Raw panorama yaw (degrees) shown at a given view yaw (radians). */
export function rawYaw(capture, viewYaw) {
	return normDeg(toDeg(viewYaw) + capture.yaw)
}

/**
 * New `yaw` for a capture: the user looks at something in the panorama and
 * clicks where that thing is on the plan.
 *
 * @param {object} capture the capture as currently displayed
 * @param {number} viewYaw current view yaw in radians
 * @param {{x:number,y:number}} spot normalised position of the capture
 * @param {{x:number,y:number}} target normalised position clicked on the plan
 * @param {{w:number,h:number}} planSize plan size in pixels
 * @return {number} yaw in degrees
 */
export function alignYaw(capture, viewYaw, spot, target, planSize) {
	return normDeg(rawYaw(capture, viewYaw) - bearing(spot, target, planSize))
}

/**
 * Direction from one plan point to another in degrees, clockwise from
 * plan-up (image y grows downwards).
 */
export function bearing(from, to, planSize) {
	const dx = (to.x - from.x) * planSize.w
	const dy = (to.y - from.y) * planSize.h
	return normDeg(toDeg(Math.atan2(dx, -dy)))
}

/**
 * Capture date from common file name patterns: date and time before the name
 * ("001_2024-07-02_1213_Scene.jpg", "2024-10-15_101148_Scene_01.jpg") and
 * camera exports ("IMG_20260930_143012_00_012.jpg").
 *
 * @param {string} name file name
 * @return {string|null} YYYY-MM-DDTHH:MM
 */
export function dateFromFilename(name) {
	const base = name.split('/').pop()
	let m = base.match(/(?:^|_)(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})/)
	if (!m) {
		m = base.match(/(?:^|_)(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})\d{2}/)
	}
	return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : null
}

/**
 * File name that carries a spot's name: the backup pattern keeps its number,
 * date and time ("001_2024-04-18_2007_<name>.jpg"), other files get date and
 * time of the capture ("2025-06-25_1114_<name>.jpg"). The folder stays.
 *
 * @param {string} file current path relative to the tour folder
 * @param {string} date capture date YYYY-MM-DDTHH:MM
 * @param {string} name spot name
 */
export function renamedFile(file, date, name) {
	const slash = file.lastIndexOf('/')
	const dir = slash >= 0 ? file.slice(0, slash + 1) : ''
	const base = file.slice(slash + 1)
	const dot = base.lastIndexOf('.')
	const ext = dot > 0 ? base.slice(dot) : ''
	const safe = name.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim() || 'Standort'
	const pattern = base.match(/^((?:\d{3}_)?\d{4}-\d{2}-\d{2}_\d{4,6}_)/)
	const prefix = pattern ? pattern[1] : `${date.slice(0, 10)}_${date.slice(11, 13)}${date.slice(14, 16)}_`
	return `${dir}${prefix}${safe}${ext}`
}

/** Readable spot name from a file name, without number, date and extension. */
export function nameFromFilename(name) {
	return name.split('/').pop()
		.replace(/\.[^.]+$/, '')
		.replace(NAMED_FILE_RE, '')
}

// "2024-04-18_2007_Zimmer 2.jpg": a file already named after its spot (by
// renamedFile() or an export that names files this way)
const NAMED_FILE_RE = /^(\d{3}_)?\d{4}-\d{2}-\d{2}_\d{4,6}_/

/**
 * Whether the spot still carries the name the camera gave its file
 * ("R0010236") – then a room name from the floor plan is worth offering.
 * A name the user chose, or a file already named after its spot, is kept.
 */
export function hasCameraName(spot) {
	return spot.captures.some((capture) => {
		const base = capture.file.split('/').pop()
		return !NAMED_FILE_RE.test(base) && nameFromFilename(base) === spot.name
	})
}

/**
 * Images in the tour folder that no spot uses yet.
 *
 * @param {object} tour
 * @param {string[]} names paths relative to the tour folder
 * @return {string[]}
 */
export function unplacedFiles(tour, names) {
	const used = new Set(tour.spots.flatMap(s => s.captures.map(c => c.file)))
	return names.filter(n => IMAGE_RE.test(n) && !used.has(n))
}

export function emptyTour(title, plan) {
	return { version: TOUR_VERSION, title, plan, spots: [] }
}

/**
 * When an image was taken: the camera's EXIF date first – it is the moment of
 * the shot, while a date in the file name may come from an export or a copy –
 * then a date in the file name, then the file's modification time.
 *
 * @param {{ exif?: string|null, file: string, mtime?: Date|null }} sources
 * @return {string|null} YYYY-MM-DDTHH:MM
 */
export function captureDate({ exif = null, file, mtime = null }) {
	return exif ?? dateFromFilename(file) ?? (mtime ? formatDate(mtime) : null)
}

function newCapture(file, date) {
	return { file, date: date ?? captureDate({ file, mtime: new Date() }), yaw: 0 }
}

/** Place an image as a new spot. `date` from captureDate(). */
export function addSpot(tour, { x, y, file, date = null }) {
	const spot = { name: nameFromFilename(file), x, y, captures: [newCapture(file, date)] }
	tour.spots.push(spot)
	return spot
}

/** Add an image as a further capture of an existing spot. */
export function addCapture(spot, { file, date = null }) {
	const capture = newCapture(file, date)
	spot.captures.push(capture)
	return capture
}

/** Format a Date as local YYYY-MM-DDTHH:MM. */
export function formatDate(date) {
	const p = (n) => String(n).padStart(2, '0')
	return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`
}

/** Link to the walkthrough's location on openstreetmap.org, building in the middle. */
export function osmUrl({ lat, lon }) {
	return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`
}

export function serializeTour(tour) {
	return JSON.stringify(parseTour(tour), null, '\t') + '\n'
}
