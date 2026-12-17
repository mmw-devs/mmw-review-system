import { open, readFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';

export interface ZipFile {
  name: string;
  path: string;
}

async function writeAll(handle: Awaited<ReturnType<typeof open>>, data: Buffer) {
  let offset = 0;
  while (offset < data.length) {
    const { bytesWritten } = await handle.write(data, offset, data.length - offset);
    if (!bytesWritten) throw new Error('ZIP 写入失败。');
    offset += bytesWritten;
  }
}

/** 生成不压缩的 ZIP。攻略资源本身已经是压缩格式，这样写可以避免再次占用大块内存。 */
export async function writeZip(target: string, files: readonly ZipFile[]): Promise<{ files:number; bytes:number }> {
  const handle = await open(target, 'wx');
  const directory: Buffer[] = [];
  let offset = 0;
  let contentBytes = 0;
  try {
    for (const file of files) {
      const data = await readFile(file.path);
      const name = Buffer.from(file.name, 'utf8');
      const crc = crc32(data);
      const header = Buffer.alloc(30);
      header.writeUInt32LE(0x04034b50, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(0x800, 6);
      header.writeUInt16LE(0, 8);
      header.writeUInt16LE(0, 10);
      header.writeUInt16LE(0, 12);
      header.writeUInt32LE(crc, 14);
      header.writeUInt32LE(data.length, 18);
      header.writeUInt32LE(data.length, 22);
      header.writeUInt16LE(name.length, 26);
      header.writeUInt16LE(0, 28);
      await writeAll(handle, header);
      await writeAll(handle, name);
      await writeAll(handle, data);
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0);
      entry.writeUInt16LE(20, 4);
      entry.writeUInt16LE(20, 6);
      entry.writeUInt16LE(0x800, 8);
      entry.writeUInt16LE(0, 10);
      entry.writeUInt16LE(0, 12);
      entry.writeUInt16LE(0, 14);
      entry.writeUInt32LE(crc, 16);
      entry.writeUInt32LE(data.length, 20);
      entry.writeUInt32LE(data.length, 24);
      entry.writeUInt16LE(name.length, 28);
      entry.writeUInt16LE(0, 30);
      entry.writeUInt16LE(0, 32);
      entry.writeUInt16LE(0, 34);
      entry.writeUInt16LE(0, 36);
      entry.writeUInt32LE(0, 38);
      entry.writeUInt32LE(offset, 42);
      directory.push(entry, name);
      offset += header.length + name.length + data.length;
      contentBytes += data.length;
    }
    const index = Buffer.concat(directory);
    await writeAll(handle, index);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(index.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);
    await writeAll(handle, end);
    return { files: files.length, bytes: contentBytes };
  } finally {
    await handle.close();
  }
}
