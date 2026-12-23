import { formatIndex } from '../content/strategy-structure';
import { headingLabel, type Block, type Issue, type Profile } from './model';
import { isNoticeTitle } from './notes';

export const IMPLICIT_MECHANIC_TITLE = '阶段通用';

export interface PlanNode {
  // 派生的阶段标识和补全的机制标题为字符串，原文标题保留原块及行内格式。
  title?: Block | string;
  introduction?: Block[];
  preparation?: Block[];
  content?: Block[];
}

interface Heading {
  level: number;
  text: string;
  notice: boolean;
  phase?: { label: string; number: string; composite: boolean };
  mechanism?: boolean;
  overview?: boolean;
}

const home = /^(攻略须知|战前准备)(?:\s*[（(].*)?$/u;
const principleTitle = /^(?:原理|机制(?:原理|说明|介绍|时间轴))(?:\s*[（(:：].*)?$/u;
const solutionTitle = /^解法\s*[:：]?$/u;
const option = /^(?:[^·]+·\s*)?(?:解法|方案)\s*(?:[0-9０-９一二三四五六七八九十甲乙丙丁]|[A-Z](?:\b|[（(]))/u;
const bracketed = /^【[^】]+】/u;

function blank(block: Block) {
  return block.kind === 'paragraph' && !block.hasImage && !block.list && !block.text.trim();
}

export function phaseMarker(text: string) {
  const label = headingLabel(text);
  return /^([Pp]\s*(\d+(?:\.\d+)?))(?=$|[\s·:：（(—-]|阶段)/u.exec(label);
}

// 只看相邻标题，避免普通段落、表格内部的小节和链接文字参与边界判断。
function headings(blocks: readonly Block[]): Map<Block, Heading> {
  const byBlock = new Map<Block, Heading>();
  const phases: Heading[] = [];
  const children = new Map<Heading, number>();
  for (const block of blocks) {
    const level = block.level;
    // H5 及更深的小标题始终随正文保留，即使标题恰好叫“原理”“解法”或“P2”。
    if (block.kind !== 'paragraph' || block.isTitle || !level || level > 4) continue;
    const text = headingLabel(block.text);
    if (!text) continue;
    // 旧稿的职能提示标题有时还带一句说明，保留在原处；只有独立提示标题才自动高亮。
    const notice = isNoticeTitle(block) || /^[·•【]?\s*(?:防护|治疗|进攻)职能注意/u.test(text);
    const heading: Heading = { level, text, notice };
    byBlock.set(block, heading);
    const match = phaseMarker(block.text);
    if (match) {
      heading.phase = { label: match[1]!, number: match[2]!, composite: false };
      phases.push(heading);
    } else if (level === 2 && phases.length && !notice) {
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

  const all = [...byBlock.values()].filter(heading => !heading.notice);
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

interface SolutionSection {
  heading?: { block: Block; offset: number };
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
  let mechanic = '';
  let solutions: SolutionSection | undefined;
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

  function add(parent: string, kind: 'm' | 'pr' | 's', node: PlanNode) {
    const key = parent + '-' + kind;
    const index = (counts.get(key) ?? 0) + 1;
    counts.set(key, index);
    const id = key + formatIndex(index);
    nodes[id] = node;
    return id;
  }

  // 阶段开头缺少机制标题时，将原稿单独收在首个机制下，避免并入后续具名机制。
  function addSection(kind: 'pr' | 's', origin: Block, content: Block[], title?: Block) {
    if (!mechanic) {
      mechanic = add(phase, 'm', { title: IMPLICIT_MECHANIC_TITLE });
      issues.push({ code: 'I_IMPLICIT_MECHANIC', severity: 'info', source: [origin.source],
        message: '此处缺少机制标题，已补充“阶段通用”机制，请核对内容归属。' });
    }
    add(mechanic, kind, title ? { title, content } : { content });
  }

  function error(code: string, message: string, block?: Block) {
    issues.push({ severity: 'error', code, message, source: block ? [block.source] : [] });
  }

  function checkLevel(block: Block, expected: number, role: string, reason?: string) {
    if (block.level === expected && !reason) return;
    issues.push({
      severity: 'info', code: 'I_HEADING_LEVEL', source: [block.source],
      message: `原文 H${block.level} 按${role}（建议 H${expected}）处理，${reason ?? '依据标题标识'}，请核对。`,
    });
  }

  // “解法”下的文字在出现具体方案时归入共用原理，否则独立构成一套解法。
  function closeSolutions() {
    if (solutions?.heading && !solutions.solutionLevel) {
      addSection('s', solutions.heading.block, solutions.beforeFirst, solutions.heading.block);
    }
    solutions = undefined;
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
        addSection('pr', block, body);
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
    if (!heading || (solutions?.solutionLevel && heading.level > solutions.solutionLevel)) {
      append(block);
      continue;
    }
    const { text, level } = heading;
    const ruleKey = key(phase, block.text);
    const decision = decisions.get(ruleKey);
    if (decision && !used.has(ruleKey)) {
      if (decision === 'continue-phase' && heading.phase && phase === duty + '-p' + heading.phase.number) {
        closeSolutions();
        mechanic = add(phase, 'm', { title:block });
        used.add(ruleKey);
        issues.push({ code:'I_PHASE_CONTINUED', severity:'info', source:[block.source],
          message:'按已确认的归属在当前阶段续接原文，原阶段与本节标题均已保留。' });
        continue;
      }
      if (decision === 'shared-summary' && solutions &&
          (!heading.phase || phase === duty + '-p' + heading.phase.number && text !== heading.phase.label)) {
        closeSolutions();
        body = takePending();
        addSection('pr', block, body, block);
        used.add(ruleKey);
        issues.push({ code:'I_SHARED_SUMMARY', severity:'info', source:[block.source],
          message:'按已确认的归属将总结放在同一机制的原理中，供全部解法共用。' });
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
      closeSolutions();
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
      mechanic = composite ? add(phase, 'm', { title: block }) : '';
      if (composite) checkLevel(block, 2, '机制', '相邻标题共用阶段编号');
      else checkLevel(block, 1, '阶段');
      continue;
    }
    if (!phase) {
      if (principleTitle.test(text) || solutionTitle.test(text) || option.test(text)) {
        error('E_HEADING_PARENT', '原理或解法缺少所属阶段，请检查阶段标题。', block);
      }
      append(block);
      continue;
    }
    if (heading.notice || heading.overview) {
      append(block);
    } else if (principleTitle.test(text)) {
      if (solutions) {
        error('E_CONTENT_UNASSIGNED', '原理出现在解法之后，请核对所属机制。', block);
        unassigned = true;
        continue;
      }
      checkLevel(block, 3, '机制原理');
      body = takePending();
      addSection('pr', block, body, block);
    } else if (solutionTitle.test(text)) {
      closeSolutions();
      checkLevel(block, 3, '解法总标题');
      body = takePending();
      solutions = { heading: { block, offset: body.length }, beforeFirst: body };
    } else if (solutions?.solutionLevel && level <= solutions.solutionLevel && /流程处理图|流程图/u.test(text)) {
      error('E_CONTENT_UNASSIGNED', '请确认流程图适用于整个机制还是最后一套方案，并调整标题层级。', block);
      unassigned = true;
    } else if (option.test(text) || (solutions?.heading && level === 4 && (solutions.solutionLevel ?? 4) === 4)) {
      solutions ??= { beforeFirst: takePending() };
      checkLevel(block, 4, '具体方案', solutions.heading ? undefined : '按标题识别为独立解法');
      body = [];
      if (!solutions.solutionLevel) {
        const { heading, beforeFirst } = solutions;
        if (heading) {
          if (counts.has(mechanic + '-s')) {
            error('E_CONTENT_UNASSIGNED', '同一机制已有解法，新增共用段落会排在已有解法之前，请核对总标题和机制范围。', heading.block);
            unassigned = true;
            solutions = undefined;
            body = undefined;
            continue;
          }
          // 总标题属于所有解法，不能放进某一个可切换的解法中。
          if (beforeFirst.every(blank)) {
            // 无共用正文时保留为 HTML 标题，标题前后空段仍按原顺序排列。
            beforeFirst.splice(heading.offset, 0, heading.block);
            addSection('pr', heading.block, beforeFirst);
          } else {
            addSection('pr', heading.block, beforeFirst, heading.block);
          }
        } else body = beforeFirst;
      }
      solutions.solutionLevel = level;
      unassigned = false;
      addSection('s', block, body, block);
    } else if (level === 2 || heading.mechanism) {
      closeSolutions();
      checkLevel(block, 2, '机制', level === 3 ? '依据相邻机制或下属方案标题' : undefined);
      mechanic = add(phase, 'm', { title: block });
    } else if (level === 1 || (solutions?.solutionLevel && level <= solutions.solutionLevel)) {
      error('E_CONTENT_UNASSIGNED', '标题所属范围不明确，请核对阶段、机制和具体方案层级。', block);
      unassigned = true;
    } else {
      append(block);
    }
  }
  closeSolutions();
  if (used.size !== decisions.size) {
    error('E_HEADING_RULE', '有标题归属配置未匹配，请检查阶段、标题和上下文。');
  }
  if (pending.length) error('E_CONTENT_UNASSIGNED', '末尾标题后仅有空段，请补充正文或核对标题层级。', pending[0]);
  if (!phase) error('E_HEADING_PARENT', '未找到明确的阶段标题，请检查 P 编号及标题样式。');
  return nodes;
}
