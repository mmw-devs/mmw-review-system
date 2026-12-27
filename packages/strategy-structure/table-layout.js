const borders = ['guide-table-inner', 'guide-table-grid'];
const horizontal = ['guide-left', 'guide-center', 'guide-right', 'guide-both'];
const vertical = ['guide-cell-top', 'guide-cell-center', 'guide-cell-bottom'];
export const TABLE_STYLE_CLASSES = [...borders, 'guide-text-vertical', 'guide-figure-circle'];
function attr(node, name) {
    return node.attrs?.find(a => a.name === name)?.value;
}
function words(value) {
    return value.split(/[ \t\n\r\f]+/u).filter(Boolean);
}
function checkClasses(node, location, issues) {
    const value = attr(node, 'class');
    if (!value)
        return;
    const classes = new Set(words(value));
    const tag = node.nodeName;
    for (const options of [borders, horizontal, vertical]) {
        const selected = options.filter(name => classes.has(name));
        if (selected.length > 1)
            issues.push(`${location}<${tag}> 不能同时使用 ${selected.join(' 和 ')}。`);
    }
    if (tag !== 'table' && borders.some(name => classes.has(name))) {
        issues.push(`${location}guide-table-inner 和 guide-table-grid 只能用于 <table>。`);
    }
    if (tag !== 'td' && tag !== 'th' && vertical.some(name => classes.has(name))) {
        issues.push(`${location}单元格垂直对齐类只能用于 <td> 或 <th>。`);
    }
    if (classes.has('guide-text-vertical') && tag !== 'span') {
        issues.push(`${location}guide-text-vertical 只能用于 <span>。`);
    }
    if (classes.has('guide-figure-circle') && (tag !== 'figure' || !classes.has('guide-figure'))) {
        issues.push(`${location}guide-figure-circle 只能用于带 guide-figure 的 <figure>。`);
    }
}
function checkCompact(value, width, location, issues) {
    const cols = words(value);
    if (!cols.length || cols.some(col => !/^[1-9][0-9]*$/u.test(col))) {
        issues.push(`${location}data-compact-cols 须为用空格分隔的正整数列号，不能留空或含前导零。`);
        return;
    }
    const seen = new Set();
    for (const col of cols) {
        if (seen.has(col))
            issues.push(`${location}data-compact-cols 重复指定第 ${col} 列。`);
        else if (Number(col) > width)
            issues.push(`${location}data-compact-cols 指定的第 ${col} 列超出表格的 ${width} 列。`);
        seen.add(col);
    }
}
// 每个实际单元格仅在跨行结束时释放一个区间。相邻区间可由下一行的一个合并格占用。
// 无需为 rowspan × colspan 个位置分配存储，也不用在每一行重扫此前的所有跨行单元格。
function available(ranges) {
    const free = [];
    for (const range of ranges.sort((a, b) => a.start - b.start)) {
        const last = free.at(-1);
        if (last && last.end + 1 === range.start)
            last.end = range.end;
        else
            free.push(range);
    }
    return free;
}
function checkGrid(table, label, locations, issues) {
    let width = 0;
    let rowNumber = 0;
    for (const body of table.childNodes ?? []) {
        if (body.nodeName !== 'tbody')
            continue;
        const rows = body.childNodes?.filter(n => n.nodeName === 'tr') ?? [];
        const released = new Map();
        for (const [i, row] of rows.entries()) {
            const line = `${label}第 ${++rowNumber} 行`;
            locations.set(row, line + '，');
            // 首行确定整表列数。以后每个 tbody 的起始行均须覆盖整行。
            const free = i === 0 ? [{ start: 1, end: width || Infinity }] : available(released.get(i) ?? []);
            let index = 0;
            for (const cell of row.childNodes ?? []) {
                if (cell.nodeName !== 'td' && cell.nodeName !== 'th')
                    continue;
                const gap = free[index];
                const start = gap?.start ?? width + 1;
                const position = `${line}第 ${start} 列`;
                locations.set(cell, position + '，');
                // 单个跨度的格式和取值范围由宿主 HTML 属性校验报告。
                const across = Number(attr(cell, 'colspan') ?? 1);
                const down = Number(attr(cell, 'rowspan') ?? 1);
                if (!Number.isInteger(across) || across < 1 || across > 1000 ||
                    !Number.isInteger(down) || down < 1 || down > 65534)
                    return;
                const end = start + across - 1;
                if (i + down > rows.length) {
                    issues.push(`${position}的 rowspan 超出当前 <tbody> 的行数。`);
                    return;
                }
                if (!gap || end > gap.end) {
                    issues.push(gap && gap.end < width
                        ? `${line}第 ${gap.end + 1} 列的合并范围与前一行重叠。`
                        : `${position}的单元格超出表格的 ${width} 列。`);
                    return;
                }
                if (rowNumber === 1)
                    width = end;
                if (end === gap.end)
                    index++;
                else
                    gap.start = end + 1;
                if (i + down < rows.length) {
                    const ranges = released.get(i + down) ?? [];
                    ranges.push({ start, end });
                    released.set(i + down, ranges);
                }
            }
            if (!width) {
                issues.push(`${line}没有单元格，无法确定列数。`);
                return;
            }
            const missing = free[index];
            if (rowNumber !== 1 && missing) {
                issues.push(`${line}第 ${missing.start} 列未被覆盖，请补齐单元格或检查合并范围。`);
                return;
            }
        }
    }
    if (!width) {
        issues.push(`${label}表格不能为空，至少应有一行单元格。`);
        return;
    }
    const compact = attr(table, 'data-compact-cols');
    if (compact !== undefined)
        checkCompact(compact, width, label, issues);
}
/** 校验单个正文片段中的表格和排版类，表、行、列按阅读顺序从 1 开始。 */
export function validateTableLayout(root) {
    const issues = [];
    const positions = new Map();
    const stack = [{ node: root, location: '' }];
    let number = 0;
    while (stack.length) {
        const { node, location } = stack.pop();
        let here = positions.get(node) ?? location;
        if (node.nodeName === 'table') {
            if (here)
                issues.push(`${here}不能嵌套表格。`);
            else {
                here = `第 ${++number} 张表，`;
                checkGrid(node, here, positions, issues);
            }
        }
        else if (attr(node, 'data-compact-cols') !== undefined) {
            issues.push(`${here}data-compact-cols 只能用于 <table>。`);
        }
        checkClasses(node, here, issues);
        const children = node.childNodes ?? [];
        for (let i = children.length - 1; i >= 0; i--)
            stack.push({ node: children[i], location: here });
    }
    return issues;
}
