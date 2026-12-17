import { crc32, deflateRawSync } from 'node:zlib';

/** 仅生成测试用的小型 ZIP，允许测试主动构造重名条目。 */
export function makeZip(parts: [string, string | Buffer][]): Buffer {
  const local: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [path, value] of parts) {
    const data = Buffer.from(value);
    const compressed = deflateRawSync(data);
    const name = Buffer.from(path);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    header.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    local.push(header, name, compressed);
    directory.push(entry, name);
    offset += header.length + name.length + compressed.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, index, end]);
}

const base = 'http://schemas.openxmlformats.org';
const rel = base + '/package/2006/relationships';
const office = base + '/officeDocument/2006/relationships';

export function makeDocx(body: string, extra: Record<string, string | Buffer> = {}, relationships = ''): Buffer {
  const parts = {
    '[Content_Types].xml': `<Types xmlns="${base}/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="png" ContentType="image/png"/>
      <Default Extension="gif" ContentType="image/gif"/>
      <Default Extension="jpg" ContentType="image/jpeg"/>
      <Default Extension="jpeg" ContentType="image/jpeg"/>
      <Override PartName="/word/document.xml"
        ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`,
    '_rels/.rels': `<Relationships xmlns="${rel}">
      <Relationship Id="r0" Type="${office}/officeDocument" Target="word/document.xml"/>
    </Relationships>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="${rel}">${relationships}</Relationships>`,
    'word/document.xml': `<w:document xmlns:w="${base}/wordprocessingml/2006/main"
      xmlns:r="${office}" xmlns:a="${base}/drawingml/2006/main"
      xmlns:pic="${base}/drawingml/2006/picture" xmlns:wp="${base}/drawingml/2006/wordprocessingDrawing"
      xmlns:mc="${base}/markup-compatibility/2006"><w:body>${body}</w:body></w:document>`,
    ...extra,
  };
  return makeZip(Object.entries(parts));
}
