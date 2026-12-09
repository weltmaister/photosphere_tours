import { describe, expect, it } from 'vitest'
import {
	MAX_MARKER_TEXT,
	TourError,
	addCapture,
	addSpot,
	alignYaw,
	bearing,
	captureAt,
	captureDays,
	captureDate,
	capturesNewestFirst,
	dateFromFilename,
	emptyTour,
	hasCameraName,
	parseTour,
	planLeavesFolder,
	rawYaw,
	renamedFile,
	resolvePath,
	serializeTour,
	sphereCorrection,
	unplacedFiles,
} from '../src/tour.js'

const deg = (d) => d * Math.PI / 180

function sample() {
	return {
		version: 1,
		title: 'EG',
		plan: '../Grundrisse/EG.png',
		spots: [
			{
				name: 'Flur',
				x: 0.25,
				y: 0.5,
				captures: [
					{ file: '001_2024-08-14_1602_Flur.jpg', date: '2024-08-14T16:02', yaw: 90 },
					{ file: '_aeltere_Versionen/2025-09-24_1031_Flur.jpg', date: '2025-09-24T10:31' },
				],
			},
			{
				name: 'Raum 2',
				x: 0.75,
				y: 0.5,
				captures: [{ file: '018_2025-09-24_1031_Raum2.jpg', date: '2025-09-24T10:31' }],
			},
		],
	}
}

describe('parseTour', () => {
	it('accepts a valid tour and defaults yaw to 0', () => {
		const tour = parseTour(sample())
		expect(tour.spots).toHaveLength(2)
		expect(tour.spots[0].captures[1].yaw).toBe(0)
		expect(tour.spots[0].captures[0].yaw).toBe(90)
	})

	it('accepts a JSON string', () => {
		expect(parseTour(JSON.stringify(sample())).title).toBe('EG')
	})

	it('accepts an empty tour', () => {
		expect(parseTour({ version: 1, plan: 'plan.png', spots: [] }).spots).toEqual([])
	})

	it('reports every problem at once', () => {
		const data = sample()
		data.plan = ''
		data.spots[0].x = 1.5
		data.spots[1].captures = []
		try {
			parseTour(data)
			expect.unreachable()
		} catch (e) {
			expect(e).toBeInstanceOf(TourError)
			expect(e.problems).toHaveLength(3)
		}
	})

	it('rejects capture paths leaving the folder', () => {
		const data = sample()
		data.spots[0].captures[0].file = '../other/x.jpg'
		expect(() => parseTour(data)).toThrow(TourError)
		data.spots[0].captures[0].file = '/abs/x.jpg'
		expect(() => parseTour(data)).toThrow(TourError)
	})

	it('rejects malformed dates and unknown versions', () => {
		const data = sample()
		data.spots[0].captures[0].date = '14.08.2024'
		expect(() => parseTour(data)).toThrow(TourError)
		expect(() => parseTour({ ...sample(), version: 2 })).toThrow(TourError)
	})

	it('rejects invalid JSON with a TourError', () => {
		expect(() => parseTour('{nope')).toThrow(TourError)
	})
})

describe('resolvePath', () => {
	it('joins relative paths and resolves ..', () => {
		expect(resolvePath('/Projekt/360/EG', '../Grundrisse/EG.png')).toBe('/Projekt/360/Grundrisse/EG.png')
		expect(resolvePath('/Projekt/360/EG', 'a/./b.jpg')).toBe('/Projekt/360/EG/a/b.jpg')
		expect(resolvePath('/', 'x.jpg')).toBe('/x.jpg')
	})

	it('refuses to climb above the root', () => {
		expect(() => resolvePath('/a', '../../x.png')).toThrow(TourError)
	})
})

describe('planLeavesFolder', () => {
	it('is false for a plan in the folder or below it', () => {
		expect(planLeavesFolder('EG.png')).toBe(false)
		expect(planLeavesFolder('./EG.png')).toBe(false)
		expect(planLeavesFolder('Plaene/EG.png')).toBe(false)
		expect(planLeavesFolder('a/../EG.png')).toBe(false)
	})

	it('is true as soon as the path climbs above the folder', () => {
		expect(planLeavesFolder('../Grundrisse/EG.png')).toBe(true)
		expect(planLeavesFolder('a/../../EG.png')).toBe(true)
		expect(planLeavesFolder('../../EG.png')).toBe(true)
	})
})

describe('timeline', () => {
	const tour = parseTour(sample())

	it('lists distinct capture days in order', () => {
		expect(captureDays(tour)).toEqual(['2024-08-14', '2025-09-24'])
	})

	it('picks the newest capture up to the selected day', () => {
		const flur = tour.spots[0]
		expect(captureAt(flur, null).date).toBe('2025-09-24T10:31')
		expect(captureAt(flur, '2025-09-24').date).toBe('2025-09-24T10:31')
		expect(captureAt(flur, '2024-12-31').date).toBe('2024-08-14T16:02')
	})

	it('returns null when a spot did not exist yet', () => {
		expect(captureAt(tour.spots[1], '2024-08-14')).toBeNull()
	})

	it('sorts captures newest first without mutating the spot', () => {
		const flur = tour.spots[0]
		const sorted = capturesNewestFirst(flur)
		expect(sorted.map(c => c.date)).toEqual(['2025-09-24T10:31', '2024-08-14T16:02'])
		expect(flur.captures[0].date).toBe('2024-08-14T16:02')
	})
})

describe('orientation', () => {
	// Photo Sphere Viewer rotates the sphere about its vertical axis by `pan`:
	// the raw panorama direction r then shows at view yaw r - pan
	// (Renderer.setSphereCorrection, DataHelper.sphericalCoordsToVector3).
	const psvViewYaw = (raw, correction) => raw - correction.pan
	const normRad = (r) => ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)

	it('turns the panorama so that plan-up is at view yaw 0', () => {
		expect(normRad(psvViewYaw(deg(90), sphereCorrection({ yaw: 90 })))).toBeCloseTo(0)
		expect(normRad(psvViewYaw(deg(250), sphereCorrection({ yaw: 250 })))).toBeCloseTo(0)
		expect(sphereCorrection({ yaw: 0 }).pan).toBeCloseTo(0)
	})

	it('maps a view yaw back to the raw panorama yaw', () => {
		// view yaw 0 shows raw yaw 90
		expect(rawYaw({ yaw: 90 }, 0)).toBeCloseTo(90)
		expect(rawYaw({ yaw: 90 }, deg(300))).toBeCloseTo(30)
		// and it is the inverse of what PSV does
		const view = psvViewYaw(deg(123), sphereCorrection({ yaw: 40 }))
		expect(rawYaw({ yaw: 40 }, view)).toBeCloseTo(123)
	})

	it('aligns from a plan point the user is looking at', () => {
		const planSize = { w: 1000, h: 500 }
		const spot = { x: 0.5, y: 0.5 }
		// target is straight to the right on the plan -> bearing 90°
		const right = { x: 0.7, y: 0.5 }
		// uncorrected capture, user looks at raw yaw 30° and sees that target
		expect(alignYaw({ yaw: 0 }, deg(30), spot, right, planSize)).toBeCloseTo(300)
		// afterwards, raw 30° must display at view yaw 90° (the bearing)
		const yaw = alignYaw({ yaw: 0 }, deg(30), spot, right, planSize)
		const viewYaw = psvViewYaw(deg(30), sphereCorrection({ yaw }))
		expect(normRad(viewYaw)).toBeCloseTo(deg(90))
	})

	it('computes the bearing between two plan points clockwise from plan-up', () => {
		const size = { w: 1000, h: 1000 }
		const c = { x: 0.5, y: 0.5 }
		expect(bearing(c, { x: 0.5, y: 0.2 }, size)).toBeCloseTo(0)
		expect(bearing(c, { x: 0.8, y: 0.5 }, size)).toBeCloseTo(90)
		expect(bearing(c, { x: 0.5, y: 0.8 }, size)).toBeCloseTo(180)
		expect(bearing(c, { x: 0.2, y: 0.5 }, size)).toBeCloseTo(270)
	})

	it('respects the plan aspect ratio when computing the bearing', () => {
		// 0.1 right and 0.1 up on a 2:1 plan is not 45°
		const yaw = alignYaw({ yaw: 0 }, 0, { x: 0.5, y: 0.5 }, { x: 0.6, y: 0.4 }, { w: 2000, h: 1000 })
		const bearing = Math.atan2(200, 100) * 180 / Math.PI
		expect(yaw).toBeCloseTo((360 - bearing) % 360)
	})
})

describe('dateFromFilename', () => {
	it('reads date and time in front of the name', () => {
		expect(dateFromFilename('001_2024-07-02_1213_Whg 7 - Flur 1.jpg')).toBe('2024-07-02T12:13')
		expect(dateFromFilename('2025-03-05_0228_Raum1 - Mitte2.jpg')).toBe('2025-03-05T02:28')
		expect(dateFromFilename('2024-10-15_101148_Flur - 2_01.jpg')).toBe('2024-10-15T10:11')
	})

	it('reads common camera names', () => {
		expect(dateFromFilename('IMG_20260930_143012_00_012.jpg')).toBe('2026-09-30T14:30')
		expect(dateFromFilename('R0010042.JPG')).toBeNull()
	})
})

describe('renamedFile', () => {
	it('keeps number, date and time of the backup pattern', () => {
		expect(renamedFile('001_2024-04-18_2007_Zimmer 2.jpg', '2024-04-18T20:07', 'Schlafzimmer'))
			.toBe('001_2024-04-18_2007_Schlafzimmer.jpg')
		expect(renamedFile('_aeltere_Versionen/2025-03-05_0228_Raum1 - Mitte2.jpg', '2025-03-05T02:28', 'Büro'))
			.toBe('_aeltere_Versionen/2025-03-05_0228_Büro.jpg')
	})

	it('gives camera files date, time and name', () => {
		expect(renamedFile('IMG_9327-HDR Panorama.jpg', '2025-06-25T11:14', 'Verkauf'))
			.toBe('2025-06-25_1114_Verkauf.jpg')
	})

	it('removes characters that are not allowed in file names', () => {
		expect(renamedFile('a.JPG', '2025-06-25T11:14', ' Lager / Keller: 1 '))
			.toBe('2025-06-25_1114_Lager - Keller- 1.JPG')
		expect(renamedFile('a.jpg', '2025-06-25T11:14', '   ')).toBe('2025-06-25_1114_Standort.jpg')
	})
})

describe('editing', () => {
	it('lists folder images that are not in the tour', () => {
		const tour = parseTour(sample())
		const names = [
			'001_2024-08-14_1602_Flur.jpg',
			'018_2025-09-24_1031_Raum2.jpg',
			'019_2026-10-01_0900_Neu.jpg',
			'360-Rundgang.json',
			'_aeltere_Versionen/2025-09-24_1031_Flur.jpg',
			'_aeltere_Versionen/2024-01-01_0800_Alt.JPG',
		]
		expect(unplacedFiles(tour, names)).toEqual([
			'019_2026-10-01_0900_Neu.jpg',
			'_aeltere_Versionen/2024-01-01_0800_Alt.JPG',
		])
	})

	it('adds spots and captures and keeps the file valid', () => {
		const tour = emptyTour('EG', '../Grundrisse/EG.png')
		const spot = addSpot(tour, { x: 0.1, y: 0.2, file: '019_2026-10-01_0900_Neu.jpg' })
		expect(spot.name).toBe('Neu')
		expect(spot.captures[0].date).toBe('2026-10-01T09:00')
		addCapture(spot, { file: 'R0010042.JPG', date: '2026-10-02T08:00' })
		expect(spot.captures[1].date).toBe('2026-10-02T08:00')
		expect(parseTour(serializeTour(tour)).spots[0].captures).toHaveLength(2)
	})
})

describe('captureDate', () => {
	it('prefers the camera date to a date in the file name', () => {
		expect(captureDate({ exif: '2023-07-24T15:00', file: '2024-01-01_0800_Flur.jpg' })).toBe('2023-07-24T15:00')
	})

	it('falls back to the file name, then to the file time', () => {
		expect(captureDate({ file: '2024-01-01_0800_Flur.jpg', mtime: new Date(2026, 0, 2, 3, 4) })).toBe('2024-01-01T08:00')
		expect(captureDate({ file: 'R0010101.jpg', mtime: new Date(2026, 0, 2, 3, 4) })).toBe('2026-01-02T03:04')
		expect(captureDate({ file: 'R0010101.jpg' })).toBeNull()
	})
})

describe('hasCameraName', () => {
	const spot = (name, file) => ({ name, x: 0, y: 0, captures: [{ file, date: '2023-07-24T15:00', yaw: 0 }] })

	it('is true while the spot is named after a camera file', () => {
		expect(hasCameraName(spot('R0010236', 'R0010236.jpg'))).toBe(true)
		expect(hasCameraName(spot('IMG_9279-HDR Panorama', 'IMG_9279-HDR Panorama.jpg'))).toBe(true)
	})

	it('is false for a name the user chose', () => {
		expect(hasCameraName(spot('Meeting room', 'R0010236.jpg'))).toBe(false)
	})

	it('is false when the file is already named after its spot', () => {
		expect(hasCameraName(spot('Meeting room', '2023-07-24_1500_Meeting room.jpg'))).toBe(false)
		expect(hasCameraName(spot('Zimmer 2', '001_2024-04-18_2007_Zimmer 2.jpg'))).toBe(false)
	})
})

const withMarkers = (markers, extra = {}) => ({
	version: 1, title: 'T', plan: 'p.png', ...extra,
	spots: [{ name: 'A', x: 0.5, y: 0.5, captures: [{ file: 'a.jpg', date: '2024-08-14T16:02', yaw: 0, markers }] }],
})

describe('markers', () => {
	it('keeps placed and unplaced markers, normalised', () => {
		const tour = parseTour(withMarkers([
			{ yaw: 370, pitch: -12, text: 'Water damage', file: '2D-Bilder/x.jpg' },
			{ file: '2D-Bilder/y.jpg' },
		]))
		expect(tour.spots[0].captures[0].markers).toEqual([
			{ yaw: 10, pitch: -12, text: 'Water damage', file: '2D-Bilder/x.jpg' },
			{ file: '2D-Bilder/y.jpg' },
		])
	})

	it('omits an empty list', () => {
		const tour = parseTour(withMarkers([]))
		expect('markers' in tour.spots[0].captures[0]).toBe(false)
	})

	it('rejects half a place, nothing to show, paths outside, long texts', () => {
		expect(() => parseTour(withMarkers([{ yaw: 3, text: 'x' }]))).toThrow(/yaw.*pitch/)
		expect(() => parseTour(withMarkers([{ yaw: 3, pitch: 2 }]))).toThrow(/text or a photo/)
		expect(() => parseTour(withMarkers([{ file: '../x.jpg' }]))).toThrow(/inside the tour folder/)
		expect(() => parseTour(withMarkers([{ text: 'x'.repeat(MAX_MARKER_TEXT + 1) }]))).toThrow(/2000/)
		expect(() => parseTour(withMarkers([{ yaw: 3, pitch: 95, text: 'x' }]))).toThrow(/pitch/)
	})

	it('round-trips through serializeTour with stable key order', () => {
		const json = serializeTour(withMarkers([{ file: 'f.jpg', text: 't', pitch: 1, yaw: 2 }]))
		expect(json).toContain('"yaw": 2,\n\t\t\t\t\t\t\t"pitch": 1,\n\t\t\t\t\t\t\t"text": "t",\n\t\t\t\t\t\t\t"file": "f.jpg"')
	})
})

describe('location', () => {
	it('keeps a valid location, rounded to 5 decimals', () => {
		const tour = parseTour(withMarkers([], { location: { lat: 52.5015612, lon: 13.3634721 } }))
		expect(tour.location).toEqual({ lat: 52.50156, lon: 13.36347 })
	})

	it('rejects coordinates out of range', () => {
		expect(() => parseTour(withMarkers([], { location: { lat: 95, lon: 0 } }))).toThrow(/location/)
	})

	it('has no location key when absent', () => {
		expect('location' in parseTour(withMarkers([]))).toBe(false)
	})
})

describe('unknown fields', () => {
	const known = () => ({
		version: 1,
		title: 'EG',
		plan: 'plan.png',
		location: { lat: 52.5, lon: 13.4 },
		spots: [{
			name: 'A',
			x: 0.5,
			y: 0.5,
			captures: [{
				file: 'a.jpg',
				date: '2024-08-14T16:02',
				yaw: 10,
				markers: [{ yaw: 1, pitch: 2, text: 'Crack', file: '2D-Bilder/a.jpg' }, { file: '2D-Bilder/b.jpg' }],
			}],
		}],
	})

	it('keeps unknown keys on every level, after the known ones in their order', () => {
		const data = {
			future: { a: 1 },
			spots: [{
				note: 'x',
				captures: [{
					markers: [{ colour: 'red', text: 'Crack', file: '2D-Bilder/a.jpg', pitch: 2, yaw: 1 }],
					exposure: 2,
					yaw: 10,
					date: '2024-08-14T16:02',
					file: 'a.jpg',
				}],
				y: 0.5,
				x: 0.5,
				name: 'A',
				tags: ['a'],
			}],
			location: { alt: 34, lon: 13.4, lat: 52.5 },
			plan: 'plan.png',
			title: 'EG',
			version: 1,
			other: null,
		}
		const tour = parseTour(JSON.parse(serializeTour(data)))
		expect(Object.keys(tour)).toEqual(['version', 'title', 'plan', 'location', 'spots', 'future', 'other'])
		expect(tour.future).toEqual({ a: 1 })
		expect(tour.other).toBeNull()
		expect(Object.keys(tour.location)).toEqual(['lat', 'lon', 'alt'])
		const spot = tour.spots[0]
		expect(Object.keys(spot)).toEqual(['name', 'x', 'y', 'captures', 'note', 'tags'])
		const capture = spot.captures[0]
		expect(Object.keys(capture)).toEqual(['file', 'date', 'yaw', 'markers', 'exposure'])
		expect(Object.keys(capture.markers[0])).toEqual(['yaw', 'pitch', 'text', 'file', 'colour'])
	})

	it('keeps validating and normalising the known fields', () => {
		const data = known()
		data.spots[0].captures[0].yaw = 370
		data.spots[0].captures[0].extra = 1
		expect(parseTour(data).spots[0].captures[0]).toMatchObject({ yaw: 10, extra: 1 })
		data.spots[0].x = 2
		expect(() => parseTour(data)).toThrow(/"x"/)
	})

	it('stores an unknown "__proto__" key as data', () => {
		const tour = parseTour('{"version":1,"plan":"p.png","spots":[],"__proto__":{"polluted":true}}')
		expect(tour.polluted).toBeUndefined()
		expect(Object.getPrototypeOf(tour)).toBe(Object.prototype)
		expect(serializeTour(tour)).toContain('"__proto__": {')
	})

	it('serialises a file with known fields only byte for byte the same', () => {
		const text = serializeTour(known())
		expect(serializeTour(parseTour(text))).toBe(text)
		expect(serializeTour(JSON.parse(text))).toBe(text)
	})
})
