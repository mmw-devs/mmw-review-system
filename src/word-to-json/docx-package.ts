import { DOMParser, type Element, type Node } from '@xmldom/xmldom';
import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';
import { ConversionError } from './model';

const MiB = 1024 * 1024;
export const MAX_DOCX_BYTES = 512 * MiB;
const MAX_PART_BYTES = 64 * MiB;
export const MAX_EXPANDED_BYTES = 768 * MiB;
const MAX_XML_BYTES = 24 * MiB;
const CONTENT_TYPES = '[Content_Types].xml';
const TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MAIN_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const REL_TYPE = 'application/vnd.openxmlformats-package.relationships+xml';

export interface Relation {
  type: string;
  target: string;
  external: boolean;
}

export interface Docx {
  main: string;
  xml(part: string): Element;
  files: Map<string, Buffer>;
  types: Map<string, string>;
  /** 包级关系以空字符串为键，其余以关系所属的部件路径为键。 */
  relations: Map<string, Map<string, Relation>>;
}

function invalid(message: string, source?: string): never {
  throw new ConversionError('E_DOCX_PACKAGE', message, source);
}

function limit(source?: string): never {
  throw new ConversionError('E_DOCX_LIMIT', 'Word 文件超出转换限额，请检查文件大小、结构和资源。', source);
}

function checkPart(part: string): void {
  if (part.length > 1024 || /[\\:?#\x00-\x1f\x7f]|%(?:2e|2f|5c)/iu.test(part)
    || part.split('/').some(segment => !segment || segment === '.' || segment === '..')) {
    invalid('Word 包内的文件路径无效。');
  }
}

async function unzip(buffer: Buffer, expandedLimit: number): Promise<Map<string, Buffer>> {
  if (buffer.length > MAX_DOCX_BYTES) limit();
  const zip = await fromBufferPromise(buffer, { strictFileNames: true, validateEntrySizes: true });
  const files = new Map<string, Buffer>();
  const seen = new Set<string>();
  let total = 0;
  const deadline = performance.now() + 60_000;
  try {
    if (zip.entryCount > 4096) limit();
    for await (const entry of zip.eachEntry()) {
      const part = entry.fileName.replace(/\/$/u, '');
      checkPart(part);
      const key = part.toLowerCase();
      if (seen.has(key)) invalid('Word 包内存在重名文件。', part);
      seen.add(key);
      if (entry.isEncrypted() || !entry.canDecodeFileData()) invalid('请使用未加密的标准 DOCX 文件。', part);
      if (entry.fileName.endsWith('/')) {
        if (entry.uncompressedSize !== 0) invalid('Word 包内的目录含有文件数据。', part);
        continue;
      }
      if (entry.uncompressedSize > MAX_PART_BYTES || total + entry.uncompressedSize > expandedLimit) limit(part);
      const data = Buffer.allocUnsafe(entry.uncompressedSize);
      let offset = 0;
      const stream = await zip.openReadStreamPromise(entry);
      for await (const chunk of stream) {
        total += chunk.length;
        if (offset + chunk.length > data.length || total > expandedLimit || performance.now() > deadline) limit(part);
        offset += chunk.copy(data, offset);
      }
      if (offset !== data.length || crc32(data) !== entry.crc32) invalid('Word 包内文件长度或校验和错误。', part);
      files.set(part, data);
    }
    return files;
  } finally {
    zip.close();
  }
}

function checkDepth(node: Node, part: string, depth = 1): void {
  if (depth > 128) limit(part);
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1) checkDepth(child, part, depth + 1);
  }
}

function xmlReader(files: Map<string, Buffer>) {
  const roots = new Map<string, Element>();
  const pending = new Map<string, string>();
  let bytes = 0;
  let tags = 0;
  function inspect(part: string): void {
    if (roots.has(part) || pending.has(part)) return;
    const data = files.get(part);
    if (!data) invalid('Word 包缺少必需的 XML 文件。', part);
    bytes += data.length;
    if (bytes > MAX_XML_BYTES) limit(part);
    try {
      const bom = data.subarray(0, 2).toString('hex');
      const encoding = bom === 'fffe' ? 'utf-16le' : bom === 'feff' ? 'utf-16be' : 'utf-8';
      const raw = new TextDecoder(encoding, { fatal: true }).decode(data);
      if (/<!DOCTYPE|<!ENTITY|\x00/iu.test(raw)) invalid('Word XML 含有禁止的声明或字符。', part);
      const declared = /^<\?xml\s+[^?]*?\bencoding\s*=\s*["']([^"']+)["']/iu.exec(raw)?.[1]?.toLowerCase();
      if (declared && declared !== encoding && !(declared === 'utf-16' && encoding.startsWith('utf-16'))) {
        invalid('Word XML 的字符编码不受支持或与声明不符。', part);
      }
      // 在创建 DOM 前先限制密集标签，避免体积小却包含大量节点的输入耗尽内存。
      for (const _ of raw.matchAll(/</gu)) if (++tags > 500_000) limit(part);
      pending.set(part, raw);
    } catch (error) {
      if (error instanceof ConversionError) throw error;
      throw new ConversionError('E_DOCX_XML', 'Word XML 编码错误，请重新导出文档。', part);
    }
  }
  function xml(part: string): Element {
    const cached = roots.get(part);
    if (cached) return cached;
    inspect(part);
    const raw = pending.get(part)!;
    pending.delete(part);
    try {
      const parser = new DOMParser({ locator: false, onError(level) { throw new Error(level); } });
      const root = parser.parseFromString(raw, 'application/xml').documentElement;
      if (!root) invalid('Word XML 缺少根元素。', part);
      checkDepth(root, part);
      roots.set(part, root);
      return root;
    } catch (error) {
      if (error instanceof ConversionError) throw error;
      throw new ConversionError('E_DOCX_XML', 'Word XML 格式错误，请重新导出文档。', part);
    }
  }
  return { inspect, xml };
}

function contentTypes(files: Map<string, Buffer>, root: Element) {
  if (root.namespaceURI !== TYPES_NS || root.localName !== 'Types') invalid('内容类型清单格式错误。', CONTENT_TYPES);
  const defaults = new Map<string, string>();
  const overrides = new Map<string, string>();
  for (const child of Array.from(root.children)) {
    const type = child.getAttribute('ContentType')?.toLowerCase();
    if (child.namespaceURI !== TYPES_NS || !type) invalid('内容类型定义无效。', CONTENT_TYPES);
    if (/macroenabled|vbaproject|vbadata/u.test(type)) invalid('请移除 Word 宏后导出 DOCX。', CONTENT_TYPES);
    if (child.localName === 'Default') {
      const ext = child.getAttribute('Extension')?.toLowerCase();
      if (!ext || defaults.has(ext)) invalid('文件扩展名的默认类型无效或重复。', CONTENT_TYPES);
      defaults.set(ext, type);
    } else if (child.localName === 'Override') {
      const name = child.getAttribute('PartName');
      if (!name?.startsWith('/')) invalid('部件类型声明缺少完整路径。', CONTENT_TYPES);
      const part = name.slice(1);
      checkPart(part);
      if (overrides.has(part)) invalid('部件类型声明重复。', part);
      overrides.set(part, type);
    } else invalid('未知的内容类型声明。', CONTENT_TYPES);
  }
  const types = new Map<string, string>();
  for (const part of files.keys()) {
    if (part === CONTENT_TYPES) continue;
    const type = overrides.get(part) ?? defaults.get(part.slice(part.lastIndexOf('.') + 1).toLowerCase());
    if (!type || (type === REL_TYPE) !== part.endsWith('.rels')) invalid('部件内容类型缺失或不匹配。', part);
    if (/(^|\/)vba(project|data)\./iu.test(part)) invalid('不支持包含宏的文档。', part);
    types.set(part, type);
  }
  return types;
}

// 关系相对于所属部件解析。不能先用 normalize 消去越过包根的 .. 段。
function resolvePart(owner: string, target: string): string {
  const path = target.startsWith('/') ? [] : owner.split('/').slice(0, -1);
  for (const segment of target.replace(/^\//u, '').split('/')) {
    if (segment === '..') {
      if (!path.pop()) invalid('Word 关系指向包外路径。', owner);
    } else if (segment !== '.') {
      path.push(segment);
    }
  }
  const part = path.join('/');
  checkPart(part);
  return part;
}

function readRelations(types: Docx['types'], xml: Docx['xml']) {
  const relations: Docx['relations'] = new Map();
  for (const [part, mime] of types) {
    if (mime !== REL_TYPE) continue;
    const match = /^(.*\/)?_rels\/([^/]*)\.rels$/u.exec(part);
    if (!match) invalid('关系文件路径错误。', part);
    const owner = (match[1] ?? '') + match[2];
    if (owner && !types.has(owner)) invalid('关系文件的所属部件不存在。', part);
    const root = xml(part);
    if (root.namespaceURI !== REL_NS || root.localName !== 'Relationships') invalid('关系清单格式错误。', part);
    const items = new Map<string, Relation>();
    for (const item of Array.from(root.children)) {
      const id = item.getAttribute('Id');
      const type = item.getAttribute('Type');
      const raw = item.getAttribute('Target');
      const mode = item.getAttribute('TargetMode') ?? 'Internal';
      if (item.namespaceURI !== REL_NS || item.localName !== 'Relationship' || !id || !type || !raw
        || items.has(id) || !['External', 'Internal'].includes(mode) || /vbaproject|vbadata/iu.test(type)) {
        invalid('Word 关系无效或标识重复。', part);
      }
      const external = mode === 'External';
      if (external && (type !== OFFICE_REL + 'hyperlink' || !/^https?:\/\//iu.test(raw) || !URL.canParse(raw))) {
        throw new ConversionError('E_EXTERNAL_RESOURCE', '仅支持 HTTP(S) 超链接，请将外部资源嵌入文档。', part);
      }
      const target = external ? raw : resolvePart(owner, raw);
      if (!external && !types.has(target)) {
        throw new ConversionError('E_ASSET_MISSING', 'Word 关系引用的部件不存在。', part);
      }
      items.set(id, { type, target, external });
    }
    relations.set(owner, items);
  }
  return relations;
}

export async function readDocx(buffer: Buffer, remaining = MAX_EXPANDED_BYTES): Promise<Docx> {
  try {
    if (!Number.isSafeInteger(remaining) || remaining <= 0) limit();
    const files = await unzip(buffer, Math.min(remaining, MAX_EXPANDED_BYTES));
    const { inspect, xml } = xmlReader(files);
    const types = contentTypes(files, xml(CONTENT_TYPES));
    for (const [part, type] of types) {
      // 未参与正文的协作记录等也检查声明与体积，只有用到的 XML 才构建 DOM。
      if (part.endsWith('.xml') || /[+/]xml$/u.test(type)) inspect(part);
    }
    const relations = readRelations(types, xml);
    const documents = Array.from(relations.get('')?.values() ?? []).filter(r => r.type === OFFICE_REL + 'officeDocument');
    const main = documents[0]?.target;
    if (!main || documents.length !== 1 || types.get(main) !== MAIN_TYPE ||
      [...types.values()].filter(type => type === MAIN_TYPE).length !== 1) {
      invalid('未找到唯一的 Word 主文档。', '_rels/.rels');
    }
    const root = xml(main);
    if (root.namespaceURI !== WORD_NS || root.localName !== 'document') invalid('不支持的 Word 主文档格式。', main);
    return { main, files, types, relations, xml };
  } catch (error) {
    if (error instanceof ConversionError) throw error;
    invalid('无法读取 Word 包，请确认文件为完整、未加密的 DOCX。');
  }
}
