import { imageSize } from 'image-size';
import { ConversionError, digest, type Issue } from './model';

export interface Resource {
  id: string;
  path: string;
  bytes: Uint8Array;
  sha256: string;
  mime: string;
  width?: number;
  height?: number;
  sources: string[];
}

export class Resources {
  readonly items = new Map<string, Resource>();
  private readonly locations = new Map<string, { number:number; label:string }[]>();
  private imageNumber = 0;
  constructor(private readonly issues: Issue[]) {}

  addDownload(bytes: Uint8Array, source: string) {
    if (!bytes.length || bytes.length > 64 * 1024 * 1024) throw new ConversionError('E_DOWNLOAD', '标点文件为空或超过 64 MiB。', source);
    const sha256 = digest(bytes);
    const id = 'waymarks-' + sha256.slice(0, 32);
    this.items.set(id, { id, bytes, sha256, mime:'application/octet-stream', path:'assets/' + sha256 + '.bin', sources:[source] });
    return id;
  }

  // 图号只统计正文，包含表格和重复位置。封面单列，不能挤占正文图号。
  add(bytes: Uint8Array, source: string, mime?: string, origin?: { part:string; section:string }): string {
    if (bytes.length > 64 * 1024 * 1024) throw new ConversionError('E_IMAGE_SIZE', '单张图片超过 64 MiB。', source);
    const hash = digest(bytes);
    const id = 'img-' + hash.slice(0, 32);
    const cell = /\/tr\[(\d+)\]\/tc\[(\d+)\]/.exec(source);
    const where = cell ? '第' + cell[1] + '行第' + cell[2] + '格' : '';
    const number = origin ? ++this.imageNumber : 0;
    const label = origin ? '第' + number + '图（' + origin.part + '） ' + origin.section + where : source === 'banner' ? '封面' : source;
    const location = { number, label };
    const existing = this.items.get(id);
    if (existing) {
      if (existing.sha256 !== hash || Buffer.compare(existing.bytes, bytes) || (mime && existing.mime !== mime)) {
        throw new ConversionError('E_IMAGE_CONFLICT', '图片内容或媒体类型冲突。', source);
      }
      existing.sources.push(source);
      this.locations.get(id)!.push(location);
      return id;
    }
    const signature = Buffer.from(bytes.subarray(0, 12)).toString('hex');
    const ext = signature.startsWith('89504e470d0a1a0a') ? 'png'
      : signature.startsWith('ffd8ff') ? 'jpeg'
      : /^47494638(37|39)61/.test(signature) ? 'gif'
      : /^52494646.{8}57454250/.test(signature) ? 'webp' : undefined;
    if (!ext || (mime !== undefined && mime !== 'image/' + ext)) {
      throw new ConversionError('E_IMAGE_TYPE', '图片格式未支持或与声明类型不符，请提供 PNG、JPEG、GIF 或 WebP。', source);
    }
    try {
      const { width, height, type } = imageSize(bytes);
      if (!width || !height || width * height > 100_000_000 || (type === 'jpg' ? 'jpeg' : type) !== ext) throw new Error();
      this.items.set(id, { id, bytes, sha256: hash, mime: 'image/' + ext, width, height,
        path: 'assets/' + hash + '.' + ext, sources: [source] });
      this.locations.set(id, [location]);
      return id;
    } catch {
      throw new ConversionError('E_IMAGE_DIMENSIONS', '图片尺寸无效或超过一亿像素。', source);
    }
  }

  reportDuplicates() {
    for (const { id, sources, width, height } of this.items.values()) {
      if (sources.length < 2) continue;
      const locations = this.locations.get(id)!;
      this.issues.push({
        code:'I_REUSE', severity:'info', source:[...sources], assetId:id,
        imageNumbers:locations.map(item => item.number).filter(n => n > 0),
        message:'相同图片 ' + width + '×' + height + '，共 ' + sources.length + ' 处。仅复用文件，请核对各处用途。\n'
          + locations.map(({ label }, i) => (i ? '  复用 ' : '  首次 ') + label).join('\n'),
      });
    }
  }
}
