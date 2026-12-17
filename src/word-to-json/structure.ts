import { formatIndex } from '../content/structural-id';
import { excerpt, type Block, type Issue, type Profile } from './model';

export interface PlanNode {
  // 仅从多个机制标题提取的阶段标识是字符串。其他标题保留原块及行内格式。
  title?: Block | string;
  introduction?: Block[];
  preparation?: Block[];
  content?: Block[];
}

interface Heading {
  level: number;
  text: string;
  phase?: { label: string; number: string; composite: boolean };
  mechanism?: boolean;
  overview?: boolean;
}

const home = /^(攻略须知|战前准备)(?:\s*[（(].*)?$/u;
const description = /^机制(?:说明|介绍|时间轴)(?:\s*[（(:：].*)?$/u;
const groupTitle = /^解法\s*[:：]?$/u;
const option = /^(?:[^·]+·\s*)?(?:解法|方案)\s*(?:[0-9０-９一二三四五六七八九十甲乙丙丁]|[A-Z](?:\b|[（(]))/u;
const note = /^[·•【]?\s*(?:防护|治疗|进攻)职能注意/u;
const bracketed = /^【[^】]+】/u;

function blank(block: Block) {
  return block.kind === 'paragraph' && !block.hasImage && !block.list && !block.text.trim();
}

function original(block?: Block) {
  const value = block ? excerpt(block.text) : undefined;
  return value ? { original: value } : {};
}

export function phaseMarker(text: string) {
  const label = text.trim().replace(/^(?:\d+(?:\.\d+)*|[一二三四五六七八九十]+)[.、．]\s*/u, '');
  return /^([Pp]\s*(\d+(?:\.\d+)?))(?=$|[\s·:：（(—-]|阶段)/u.exec(label);
}

// 只看相邻标题，避免普通段落、表格内部的小节和链接文字参与边界判断。
function headings(blocks: readonly Block[]): Map<Block, Heading> {
  const byBlock = new Map<Block, Heading>();
  const phases: Heading[] = [];
  const children = new Map<Heading, number>();
  for (const block of blocks) {
    const level = block.level;
    if (block.kind !== 'paragraph' || block.isTitle || !level || level > 6) continue;
    const text = block.text.trim().replace(/^(?:\d+(?:\.\d+)*|[一二三四五六七八九十]+)[.、．]\s*/u, '');
    if (!text) continue;
    const heading: Heading = { level, text };
    byBlock.set(block, heading);
    const match = phaseMarker(block.text);
    if (match) {
      heading.phase = { label: match[1]!, number: match[2]!, composite: false };
      phases.push(heading);
    } else if (level === 2 && phases.length && !note.test(text)) {
      const last = phases.at(-1)!;
      children.set(last, (children.get(last) ?? 0) + 1);
    }
  }

  // 单独的“P1 · 名称”仍是阶段。多个同 P 的并列标题才可拆出共同阶段。
  for (const [i, heading] of phases.entries()) {
    const phase = heading.phase!;
    const previous = phases[i - 1];
    const next = phases[i + 1];
    if ((children.get(heading) ?? 0) >= 2 || !/^\s*·\s*\S/u.test(heading.text.slice(phase.label.length))) continue;
    phase.composite = (previous?.phase?.number === phase.number && previous.text !== heading.text)
      || (next?.phase?.number === phase.number && next.text !== heading.text && next.text.includes('·'));
  }

  const all = [...byBlock.values()];
  for (const [i, heading] of all.entries()) {
    if (heading.level !== 3 || heading.phase) continue;
    const next = all[i + 1];
    // “机制介绍”统领同级【机制】系列时是阶段内的小标题，可能没有直属正文。
    heading.overview = heading.text === '机制介绍' && next?.level === 3 && bracketed.test(next.text);
    // 同级的【机制】系列以及直接统领四级方案的三级标题。
    heading.mechanism = (next?.level === 4 && option.test(next.text))
      || (bracketed.test(heading.text) && [all[i - 1], next].some(
        sibling => sibling?.level === 3 && bracketed.test(sibling.text),
      ));
  }
  return byBlock;
}

interface Group {
  id: string;
  explicit: boolean;
  beforeFirst: Block[];
  solutionLevel?: number;
}

export function splitDocument(blocks: readonly Block[], duty: string, issues: Issue[],
  rules: Profile['headingRules'] = []): Record<string, PlanNode> {
  const nodes: Record<string, PlanNode> = Object.create(null);
  const root: PlanNode = {};
  nodes[duty] = root;
  const counts = new Map<string, number>();
  let section: 'introduction' | 'preparation' = 'introduction';
  let noticeSeen = false;
  let phase = '';
  let owner = '';
  let group: Group | undefined;
  let body: Block[] | undefined;
  let unassigned = false;
  let pending: Block[] = [];
  // 确认只在指定阶段内匹配一次，不改变其他稿件对重复阶段和流程图的检查。
  const key = (id: string, text: string) => id + '/' + text.normalize('NFKC').replace(/\s+/gu, '');
  const decisions = new Map(rules.map(rule => [key(duty + '-p' + rule.phase, rule.title), rule.role]));
  const used = new Set<string>();
  if (decisions.size !== rules.length) {
    issues.push({ code:'E_HEADING_RULE', severity:'error', message:'同一阶段的标题归属配置重复。', source:[] });
    return nodes;
  }

  // 连续标题之间的空段按原序留给下一段实际正文，不为排版空行单建正文节点。
  function takePending() {
    const result = pending;
    pending = [];
    return result;
  }

  function add(parent: string, kind: 'm' | 'content' | 'desc' | 'g' | 's', node: PlanNode) {
    const key = parent + '-' + kind;
    const index = (counts.get(key) ?? 0) + 1;
    counts.set(key, index);
    const id = key + formatIndex(index);
    nodes[id] = node;
    return id;
  }

  function error(code: string, message: string, block?: Block) {
    issues.push({ severity: 'error', code, message, source: block ? [block.source] : [], ...original(block) });
  }

  function checkLevel(block: Block, expected: number, role: string, reason?: string) {
    if (block.level === expected && !reason) return;
    issues.push({
      severity: 'info', code: 'I_HEADING_LEVEL', source: [block.source],
      message: `原文 H${block.level} 按${role}（建议 H${expected}）处理，${reason ?? '依据标题标识'}，请核对。`,
      ...original(block),
    });
  }

  // “解法”下首段正文的去向要等看到首套方案或组结束后才能确定。
  function closeGroup() {
    if (group && !group.solutionLevel) add(group.id, 's', { content: group.beforeFirst });
    group = undefined;
    body = undefined;
    unassigned = false;
  }

  function append(block: Block) {
    if (unassigned) return;
    if (!(phase ? body : root[section]) && blank(block)) {
      pending.push(block);
    } else if (!phase) {
      (root[section] ??= takePending()).push(block);
    } else {
      if (!body) {
        body = takePending();
        add(owner, owner === phase ? 'content' : 'desc', { content: body });
      }
      body.push(block);
    }
  }

  const first = blocks.find(block => block.isTitle || block.text.trim() || block.hasImage || block.kind === 'table');
  if (!first?.isTitle || first.kind !== 'paragraph' || !first.text.trim()) {
    error('E_DOCUMENT_TITLE', '正文之前缺少明确的文档标题。', first);
    return nodes;
  }
  root.title = first;
  const byBlock = headings(blocks);
  for (const block of blocks) {
    if (block === first) continue;
    if (block.isTitle) {
      error('E_DOCUMENT_TITLE', '文档标题重复，请保留一处明确的文档标题。', block);
      continue;
    }
    const heading = byBlock.get(block);
    if (!heading) {
      append(block);
      continue;
    }
    const { text, level } = heading;
    const ruleKey = key(phase, block.text);
    const decision = decisions.get(ruleKey);
    if (decision && !used.has(ruleKey)) {
      if (decision === 'continue-phase' && heading.phase && phase === duty + '-p' + heading.phase.number) {
        closeGroup();
        owner = add(phase, 'm', { title:block });
        used.add(ruleKey);
        issues.push({ code:'I_PHASE_CONTINUED', severity:'info', source:[block.source],
          message:'按已确认的归属在当前阶段续接原文，原阶段与本节标题均已保留。', ...original(block) });
        continue;
      }
      if (decision === 'shared-summary' && group &&
          (!heading.phase || phase === duty + '-p' + heading.phase.number && text !== heading.phase.label)) {
        closeGroup();
        body = takePending();
        add(owner, 'content', { title:block, content:body });
        used.add(ruleKey);
        issues.push({ code:'I_SHARED_SUMMARY', severity:'info', source:[block.source],
          message:'按已确认的归属将总结放在解法组的上级，供全部方案共用。', ...original(block) });
        continue;
      }
    }
    const front = home.exec(text)?.[1];
    if (front) {
      if (phase || section === 'preparation' || (front === '攻略须知' && noticeSeen)) {
        error('E_HOME_SECTION', '首页标题重复或位置错误，请检查攻略须知和战前准备的先后与所属范围。', block);
        continue;
      }
      checkLevel(block, 1, front);
      if (front === '战前准备') section = 'preparation';
      else noticeSeen = true;
      append(block);
      continue;
    }
    if (heading.phase) {
      closeGroup();
      const { label, number, composite } = heading.phase;
      const id = duty + '-p' + number;
      if (!/^[1-9]\d*(?:\.[1-9]\d*)?$/u.test(number)) {
        error('E_PHASE_NUMBER', '阶段及小阶段编号应从 1 开始，不能有前导零。', block);
        unassigned = true;
        continue;
      }
      if (nodes[id] && (!composite || phase !== id)) {
        error('E_PHASE_DUPLICATE', '独立阶段重复，请核对阶段编号及其下属机制的范围。', block);
        unassigned = true;
        continue;
      }
      phase = id;
      nodes[phase] ??= { title: composite ? label : block };
      owner = composite ? add(phase, 'm', { title: block }) : phase;
      if (composite) checkLevel(block, 2, '机制', '相邻标题共用阶段编号');
      else checkLevel(block, 1, '阶段');
      continue;
    }
    if (!phase) {
      if (description.test(text) || groupTitle.test(text) || option.test(text)) {
        error('E_HEADING_PARENT', '说明或解法缺少所属阶段，请检查阶段标题。', block);
      }
      append(block);
      continue;
    }
    if (note.test(text) || heading.overview) {
      append(block);
    } else if (description.test(text)) {
      if (group) {
        error('E_CONTENT_UNASSIGNED', '说明出现在解法之后，请核对说明所对应的阶段或机制。', block);
        unassigned = true;
        continue;
      }
      checkLevel(block, 3, '机制说明');
      body = takePending();
      add(owner, 'desc', { title: block, content: body });
    } else if (groupTitle.test(text)) {
      closeGroup();
      checkLevel(block, 3, '解法总标题');
      body = takePending();
      group = { id: add(owner, 'g', { title: block }), explicit: true, beforeFirst: body };
    } else if (group?.solutionLevel && level <= group.solutionLevel && /流程处理图|流程图/u.test(text)) {
      error('E_CONTENT_UNASSIGNED', '请确认流程图适用于整个机制还是最后一套方案，并调整标题层级。', block);
      unassigned = true;
    } else if (option.test(text) || (group?.explicit && level === 4 && (group.solutionLevel ?? 4) === 4)) {
      group ??= { id: add(owner, 'g', {}), explicit: false, beforeFirst: takePending() };
      checkLevel(block, 4, '具体方案', group.explicit ? undefined : '按方案标识合并到无标题解法组');
      body = [];
      if (!group.solutionLevel && group.beforeFirst.length) {
        if (group.beforeFirst.every(blank)) body = group.beforeFirst;
        else add(owner, 'desc', { content: group.beforeFirst });
      }
      group.solutionLevel = level;
      unassigned = false;
      add(group.id, 's', { title: block, content: body });
    } else if (level === 2 || heading.mechanism) {
      closeGroup();
      checkLevel(block, 2, '机制', level === 3 ? '依据相邻机制或下属方案标题' : undefined);
      owner = add(phase, 'm', { title: block });
    } else if (level === 1 || (group?.solutionLevel && level <= group.solutionLevel)) {
      error('E_CONTENT_UNASSIGNED', '标题所属范围不明确，请核对阶段、机制和具体方案层级。', block);
      unassigned = true;
    } else {
      append(block);
    }
  }
  closeGroup();
  if (used.size !== decisions.size) {
    error('E_HEADING_RULE', '有标题归属配置未匹配，请检查阶段、标题和上下文。');
  }
  if (pending.length) error('E_CONTENT_UNASSIGNED', '末尾标题后仅有空段，请补充正文或核对标题层级。', pending[0]);
  if (!phase) error('E_HEADING_PARENT', '未找到明确的阶段标题，请检查 P 编号及标题样式。');
  return nodes;
}
