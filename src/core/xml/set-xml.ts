/**
 * .ntmset.xml reader/writer: one to four courses in one file, each with the course slot it goes into.
 * The courses are ordinary <course> elements (course-xml.ts); assets used by several of them are stored once.
 * Like course files, a set holds no game data, and save -> load -> save is byte-identical.
 */
import type { Course } from '../model/course';
import {
  XML_HEAD, CourseXmlError, arr, checkHash, courseElement, courseFromNode, esc, num, parseXmlDoc, sharedKey, str, text, type Node,
} from './course-xml';

export const SET_NS = 'https://turfmaker.invalid/ns/courseset/1';
export const SET_FORMAT_VERSION = 1;
export const MAX_SET_XML_BYTES = 64 * 1024 * 1024;
export const SET_SLOTS = 4;

export interface SetEntry { /** 0 USA, 1 Germany, 2 Japan, 3 Australia */ slot: number; course: Course }
export interface CourseSet { name: string; author: string; licence: string; description: string; courses: SetEntry[] }

const at = (k: string, v: string | number) => ' ' + k + '="' + esc(String(v)) + '"';

/** Is this text a course set (and not a single course)? Looks at the root element only. */
export function isCourseSetXml(xml: string): boolean {
  return /^\s*(?:<\?[^>]*\?>\s*|<!--[\s\S]*?-->\s*)*<courseSet[\s>]/.test(xml);
}

export function courseSetToXml(s: CourseSet): string {
  const entries = [...s.courses].sort((x, y) => x.slot - y.slot);
  checkSlots(entries.map(e => e.slot));
  const count = new Map<string, number>(), byKey = new Map<string, { id: string; sha256: string; xml: string }>();
  for (const { course } of entries) {
    for (const e of course.embeddedAssets) byKey.set(sharedKey(e), e);
    for (const k of new Set(course.embeddedAssets.map(sharedKey))) count.set(k, (count.get(k) ?? 0) + 1);
  }
  const common = [...count].filter(([, n]) => n > 1).map(([k]) => k).sort();
  const shared = new Map(common.map(k => [k, byKey.get(k)!.xml] as const));
  const L = ['<courseSet' + at('xmlns', SET_NS) + at('formatVersion', SET_FORMAT_VERSION) + at('name', s.name) + at('author', s.author) + at('licence', s.licence) + '>',
    '<description>' + esc(s.description) + '</description>', '<sharedAssets>'];
  for (const k of common) { const e = byKey.get(k)!; L.push('  <embedded' + at('id', e.id) + at('sha256', e.sha256) + '>' + esc(e.xml) + '</embedded>'); }
  L.push('</sharedAssets>');
  for (const e of entries) L.push('<entry' + at('slot', e.slot) + '>', courseElement(e.course, shared) + '</entry>');
  L.push('</courseSet>');
  return XML_HEAD + L.join('\n') + '\n';
}

/** Parse and validate every course of the set. Throws CourseXmlError with a readable message; never returns half a set. */
export function courseSetFromXml(xml: string): CourseSet {
  const root = parseXmlDoc(xml, MAX_SET_XML_BYTES)['courseSet'] as Node | undefined;
  if (!root || typeof root !== 'object') throw new CourseXmlError('root element must be <courseSet>');
  if (str(root, 'xmlns', SET_NS) !== SET_NS) throw new CourseXmlError('unknown namespace');
  const ver = num(root, 'formatVersion', undefined, 1, 1000);
  if (ver > SET_FORMAT_VERSION) throw new CourseXmlError('made by a newer editor (set format ' + ver + ')');
  const shared = new Map<string, string>();
  for (const e of arr(arr(root['sharedAssets'])[0]?.['embedded'])) shared.set(sharedKey({ id: str(e, 'id'), sha256: checkHash(str(e, 'sha256')) }), text(e));
  const nodes = arr(root['entry']), slots = nodes.map(n => num(n, 'slot', undefined, 0, SET_SLOTS - 1));
  checkSlots(slots);
  const courses = nodes.map((n, i): SetEntry => {
    try { return { slot: slots[i]!, course: courseFromNode(arr(n['course'])[0], shared) }; }
    catch (e) { throw new CourseXmlError('course ' + (i + 1) + ' of the set: ' + (e as Error).message); }
  });
  return { name: str(root, 'name', ''), author: str(root, 'author', ''), licence: str(root, 'licence', ''), description: text(root['description']),
    courses: courses.sort((x, y) => x.slot - y.slot) };
}

function checkSlots(slots: number[]): void {
  if (!slots.length) throw new CourseXmlError('a set needs at least one course');
  if (slots.length > SET_SLOTS || new Set(slots).size !== slots.length) throw new CourseXmlError('a set holds at most one course for each of the ' + SET_SLOTS + ' course slots');
}
