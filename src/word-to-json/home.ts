import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { inspectHome, type DutyHome } from '../content/strategy-structure';
import { ConversionError, digest } from './model';
import type { Resources } from './resources';

// 只改写实际的 img 属性，不替换图注或宏中同名的文字。
function mapAssets(home: DutyHome, resolve: (id: string, download: boolean) => string) {
  for (const { name, type, value } of inspectHome(home).fields) {
    if (type === 'httpUrl') continue;
    let next = value;
    if (type === 'asset') next = resolve(value, name === 'waymarks/download');
    else {
      const stack: Html.ChildNode[] = [...parseFragment(value, { sourceCodeLocationInfo: true }).childNodes];
      const edits: { start: number; end: number; id: string }[] = [];
      while (stack.length) {
        const n = stack.pop()!;
        if (!('tagName' in n)) continue;
        stack.push(...n.childNodes);
        const id = n.attrs.find(a => a.name === 'data-asset')?.value;
        const loc = n.sourceCodeLocation?.attrs?.['data-asset'];
        if (n.tagName === 'img' && id && loc) edits.push({ start:loc.startOffset, end:loc.endOffset, id });
      }
      for (const { start, end, id } of edits.sort((a,b) => b.start-a.start)) {
        next = next.slice(0,start) + 'data-asset="' + resolve(id, false) + '"' + next.slice(end);
      }
    }
    const path = name.split('/');
    const key = path.pop()!;
    const owner = path.reduce<object>((obj, k) => Reflect.get(obj, k), home);
    Reflect.set(owner, key, next);
  }
}

export function homeAttachments(home?: DutyHome) {
  const names = new Set<string>();
  if (home) mapAssets(structuredClone(home), id => { names.add(id); return id; });
  return names;
}

export function importHome(home: DutyHome, attachments: ReadonlyMap<string, Uint8Array> | undefined,
  resources: Resources, inputs: Record<string,string>) {
  mapAssets(home, (id, download) => {
    const bytes = attachments?.get(id);
    const source = 'home/' + id;
    if (!bytes) throw new ConversionError('E_HOME_ATTACHMENT', '缺少首页附件 ' + id, source);
    inputs[source] = digest(bytes);
    return download ? resources.addDownload(bytes, source) : resources.add(bytes, source);
  });
}
