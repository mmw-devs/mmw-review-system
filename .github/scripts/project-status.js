"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncProject = syncProject;
const PROJECT_ID = 'PVT_kwDOEZ3OY84BuctQ';
const FIELDS = {
    status: 'PVTSSF_lADOEZ3OY84BuctQzhshKD4',
    area: 'PVTSSF_lADOEZ3OY84BuctQzhshKZ8',
    lane: 'PVTSSF_lADOEZ3OY84BuctQzhshKc4',
};
const STATUS = {
    todo: '8009fef2',
    inProgress: '0b376197',
    review: '0311ce73',
    waiting: '9261bb51',
    done: 'c19850c2',
    blocked: '468704f4',
};
const AREA = {
    dev: 'f15e776f',
    content: 'eae90fb9',
};
const LANE = {
    dev: 'b6493480',
    content: '2bfde0cc',
};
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
async function setStatus(github, itemId, optionId) {
    await setField(github, itemId, FIELDS.status, optionId);
}
async function syncProject({ github, context, core, mode, }) {
    const { payload } = context;
    const pr = payload.pull_request;
    if (mode === 'waiting' || mode === 'done' || mode === 'blocked') {
        if (!pr) {
            core.info('没有 pull_request，跳过项目状态更新。');
            return;
        }
        if (!pr.node_id) {
            core.info(`PR #${pr.number} 缺少 node_id，跳过项目状态更新。`);
            return;
        }
        const itemId = await ensureItem(github, pr.node_id);
        const optionId = mode === 'waiting'
            ? STATUS.waiting
            : mode === 'done'
                ? STATUS.done
                : STATUS.blocked;
        await setStatus(github, itemId, optionId);
        core.info(`project-sync ${mode}: PR #${pr.number}, item ${itemId}`);
        return;
    }
    const issue = payload.issue;
    if (!issue && !pr) {
        core.info('没有可同步的 issue 或 pull_request，跳过。');
        return;
    }
    let status = null;
    let area = null;
    let lane = null;
    let subjectNumber;
    let subjectNodeId;
    if (issue) {
        if (!issue.node_id) {
            core.info(`Issue #${issue.number} 缺少 node_id，跳过项目状态更新。`);
            return;
        }
        status = issue.state === 'closed' ? STATUS.done : STATUS.todo;
        subjectNumber = issue.number;
        subjectNodeId = issue.node_id;
    }
    else if (pr) {
        if (!pr.node_id) {
            core.info(`PR #${pr.number} 缺少 node_id，跳过项目状态更新。`);
            return;
        }
        const base = pr.base.ref;
        if (base === 'lane/dev') {
            area = AREA.dev;
            lane = LANE.dev;
        }
        else if (base === 'lane/content') {
            area = AREA.content;
            lane = LANE.content;
        }
        if (pr.merged) {
            // promotion 流程负责把合并后的卡片从“待晋级”推进到“已完成”或“阻塞”。
            status = null;
        }
        else if (pr.state === 'closed') {
            status = STATUS.todo;
        }
        else if (pr.draft) {
            status = STATUS.inProgress;
        }
        else {
            status = STATUS.review;
        }
        subjectNumber = pr.number;
        subjectNodeId = pr.node_id;
    }
    else {
        return;
    }
    const itemId = await ensureItem(github, subjectNodeId);
    if (status)
        await setStatus(github, itemId, status);
    if (area)
        await setField(github, itemId, FIELDS.area, area);
    if (lane)
        await setField(github, itemId, FIELDS.lane, lane);
    core.info(`project-sync sync: ${issue ? 'issue' : 'pull request'} #${subjectNumber}, item ${itemId}`);
}
