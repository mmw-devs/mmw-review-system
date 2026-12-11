"use strict";
const PROJECT_ID = 'PVT_kwDOEZ3OY84BuctQ';
const FIELDS = {
    status: 'PVTSSF_lADOEZ3OY84BuctQzhshKD4',
    area: 'PVTSSF_lADOEZ3OY84BuctQzhshKZ8',
    lane: 'PVTSSF_lADOEZ3OY84BuctQzhshKc4',
};
// 项目字段选项的镜像：选项在 GitHub 上创建，改选项必须同步这里的 id。
const STATUS_IDS = {
    todo: '8009fef2',
    inProgress: '0b376197',
    review: '0311ce73',
    waiting: '9261bb51',
    done: 'c19850c2',
    blocked: '468704f4',
    canceled: '6a9177a0',
};
const STATUS_LABELS = {
    todo: '待处理',
    inProgress: '进行中',
    review: '审核中',
    waiting: '待晋级',
    done: '已完成',
    blocked: '阻塞',
    canceled: '已取消',
};
// 状态机的唯一事实来源：事件 → 状态。所有写入方都通过这张表取结果，
// 不允许在调用方另写判断。人读版本在 docs/board-card-spec.md 第 8 节，
// 两者由 tests/project-status.test.ts 的一致性用例校验。
const TRANSITIONS = {
    'issue.opened': 'todo',
    'issue.reopened.assigned': 'inProgress',
    'issue.reopened.unassigned': 'todo',
    'issue.assigned': 'inProgress',
    'issue.unassigned.last': 'todo',
    'issue.closed.completed': 'done',
    'issue.closed.notPlanned': 'canceled',
    'pr.opened.draft': 'inProgress',
    'pr.opened.ready': 'review',
    'pr.converted_to_draft': 'inProgress',
    'pr.ready_for_review': 'review',
    'pr.closed.merged': 'waiting',
    'pr.closed.unmerged': 'canceled',
    'promote.succeeded': 'done',
    'promote.failed': 'blocked',
};
const AREA = {
    dev: 'f15e776f',
    content: 'eae90fb9',
};
const LANE = {
    dev: 'b6493480',
    content: '2bfde0cc',
};
function issueEvent(action, issue) {
    switch (action) {
        case 'opened':
            return 'issue.opened';
        case 'reopened':
            return issue.assignees?.length ? 'issue.reopened.assigned' : 'issue.reopened.unassigned';
        case 'assigned':
            return 'issue.assigned';
        case 'unassigned':
            return issue.assignees?.length ? null : 'issue.unassigned.last';
        case 'closed':
            return issue.state_reason === 'not_planned' ? 'issue.closed.notPlanned' : 'issue.closed.completed';
        default:
            return null;
    }
}
function pullRequestEvent(action, pr) {
    switch (action) {
        case 'opened':
        case 'reopened':
            return pr.draft ? 'pr.opened.draft' : 'pr.opened.ready';
        case 'converted_to_draft':
            return 'pr.converted_to_draft';
        case 'ready_for_review':
            return 'pr.ready_for_review';
        case 'closed':
            return pr.merged ? 'pr.closed.merged' : 'pr.closed.unmerged';
        default:
            return null;
    }
}
async function findItem(github, contentId) {
    let cursor = null;
    while (true) {
        const data = await github.graphql(`query($projectId: ID!, $cursor: String) {
        node(id: $projectId) {
          ... on ProjectV2 {
            items(first: 100, after: $cursor) {
              pageInfo { hasNextPage endCursor }
              nodes {
                id
                content {
                  ... on Issue { id }
                  ... on PullRequest { id }
                }
              }
            }
          }
        }
      }`, { projectId: PROJECT_ID, cursor });
        const connection = data.node?.items;
        if (!connection)
            return null;
        const hit = connection.nodes.find((node) => node.content && node.content.id === contentId);
        if (hit)
            return hit.id;
        if (!connection.pageInfo.hasNextPage)
            return null;
        cursor = connection.pageInfo.endCursor;
    }
}
async function ensureItem(github, contentId) {
    const existing = await findItem(github, contentId);
    if (existing)
        return existing;
    const data = await github.graphql(`mutation($projectId: ID!, $contentId: ID!) {
      addProjectV2ItemById(input: {
        projectId: $projectId,
        contentId: $contentId
      }) {
        item { id }
      }
    }`, { projectId: PROJECT_ID, contentId });
    return data.addProjectV2ItemById.item.id;
}
async function setField(github, itemId, fieldId, optionId) {
    await github.graphql(`mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId,
        itemId: $itemId,
        fieldId: $fieldId,
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }`, { projectId: PROJECT_ID, itemId, fieldId, optionId });
}
async function setStatus(github, itemId, optionId, fieldId = FIELDS.status) {
    await setField(github, itemId, fieldId, optionId);
}
async function syncProject({ github, context, core, event, }) {
    const { payload } = context;
    const action = payload.action;
    const pr = payload.pull_request;
    const issue = payload.issue;
    const subject = issue
        ? issue.node_id
            ? { kind: 'issue', number: issue.number, nodeId: issue.node_id }
            : null
        : pr
            ? pr.node_id
                ? { kind: 'pr', number: pr.number, nodeId: pr.node_id }
                : null
            : null;
    if (!subject) {
        core.info('没有带 node_id 的 issue 或 pull_request，跳过项目状态更新。');
        return;
    }
    const eventName = event ?? (issue ? issueEvent(action, issue) : pullRequestEvent(action, pr));
    if (!eventName) {
        core.info('没有匹配的状态迁移事件，跳过项目状态更新。');
        return;
    }
    const statusKey = TRANSITIONS[eventName];
    if (!statusKey) {
        core.info(`没有定义事件 ${eventName} 的目标状态，跳过项目状态更新。`);
        return;
    }
    const itemId = await ensureItem(github, subject.nodeId);
    if (subject.kind === 'pr') {
        const base = pr.base.ref;
        if (base === 'lane/dev') {
            await setField(github, itemId, FIELDS.area, AREA.dev);
            await setField(github, itemId, FIELDS.lane, LANE.dev);
        }
        else if (base === 'lane/content') {
            await setField(github, itemId, FIELDS.area, AREA.content);
            await setField(github, itemId, FIELDS.lane, LANE.content);
        }
    }
    await setStatus(github, itemId, STATUS_IDS[statusKey]);
    core.info(`project-sync ${eventName} -> ${STATUS_LABELS[statusKey]}: ${subject.kind} #${subject.number}, item ${itemId}`);
}
// 晋级和分支策略的工作流直接 require 这个函数；一致性用例还需要读事件表。
(function (syncProject) {
    syncProject.transitions = TRANSITIONS;
    syncProject.statusLabels = STATUS_LABELS;
    syncProject.statusIds = STATUS_IDS;
})(syncProject || (syncProject = {}));
module.exports = syncProject;
