import type { Context, Core, GithubClient } from './types';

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

interface ProjectItemNode {
  id: string;
  content?: { id?: string } | null;
}

interface ProjectItemsData {
  node?: {
    items: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: ProjectItemNode[];
    };
  } | null;
}

interface AddProjectItemData {
  addProjectV2ItemById: { item: { id: string } };
}

async function findItem(github: GithubClient, contentId: string): Promise<string | null> {
  let cursor: string | null = null;
  while (true) {
    const data: ProjectItemsData = await github.graphql<ProjectItemsData>(
      `query($projectId: ID!, $cursor: String) {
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
      }`,
      { projectId: PROJECT_ID, cursor },
    );

    const connection: NonNullable<ProjectItemsData['node']>['items'] | undefined = data.node?.items;
    if (!connection) return null;
    const hit = connection.nodes.find(
      (node: ProjectItemNode) => node.content && node.content.id === contentId,
    );
    if (hit) return hit.id;
    if (!connection.pageInfo.hasNextPage) return null;
    cursor = connection.pageInfo.endCursor;
  }
}

async function ensureItem(github: GithubClient, contentId: string): Promise<string> {
  const existing = await findItem(github, contentId);
  if (existing) return existing;

  const data = await github.graphql<AddProjectItemData>(
    `mutation($projectId: ID!, $contentId: ID!) {
      addProjectV2ItemById(input: {
        projectId: $projectId,
        contentId: $contentId
      }) {
        item { id }
      }
    }`,
    { projectId: PROJECT_ID, contentId },
  );
  return data.addProjectV2ItemById.item.id;
}

async function setField(
  github: GithubClient,
  itemId: string,
  fieldId: string,
  optionId: string,
): Promise<void> {
  await github.graphql(
    `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId,
        itemId: $itemId,
        fieldId: $fieldId,
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }`,
    { projectId: PROJECT_ID, itemId, fieldId, optionId },
  );
}

async function setStatus(github: GithubClient, itemId: string, optionId: string): Promise<void> {
  await setField(github, itemId, FIELDS.status, optionId);
}

type SyncMode = 'sync' | 'waiting' | 'done' | 'blocked';

interface SyncProjectOptions {
  github: GithubClient;
  context: Context;
  core: Core;
  mode: SyncMode;
}

async function syncProject({
  github,
  context,
  core,
  mode,
}: SyncProjectOptions): Promise<void> {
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
    const optionId =
      mode === 'waiting'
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

  let status: string | null = null;
  let area: string | null = null;
  let lane: string | null = null;
  let subjectNumber: number;
  let subjectNodeId: string;

  if (issue) {
    if (!issue.node_id) {
      core.info(`Issue #${issue.number} 缺少 node_id，跳过项目状态更新。`);
      return;
    }
    status = issue.state === 'closed' ? STATUS.done : STATUS.todo;
    subjectNumber = issue.number;
    subjectNodeId = issue.node_id;
  } else if (pr) {
    if (!pr.node_id) {
      core.info(`PR #${pr.number} 缺少 node_id，跳过项目状态更新。`);
      return;
    }
    const base = pr.base.ref;
    if (base === 'lane/dev') {
      area = AREA.dev;
      lane = LANE.dev;
    } else if (base === 'lane/content') {
      area = AREA.content;
      lane = LANE.content;
    }

    if (pr.merged) {
      // promotion 流程负责把合并后的卡片从“待晋级”推进到“已完成”或“阻塞”。
      status = null;
    } else if (pr.state === 'closed') {
      status = STATUS.todo;
    } else if (pr.draft) {
      status = STATUS.inProgress;
    } else {
      status = STATUS.review;
    }
    subjectNumber = pr.number;
    subjectNodeId = pr.node_id;
  } else {
    return;
  }

  const itemId = await ensureItem(github, subjectNodeId);

  if (status) await setStatus(github, itemId, status);
  if (area) await setField(github, itemId, FIELDS.area, area);
  if (lane) await setField(github, itemId, FIELDS.lane, lane);

  core.info(
    `project-sync sync: ${issue ? 'issue' : 'pull request'} #${subjectNumber}, item ${itemId}`,
  );
}

// 晋级中的旧工作流仍会直接调用 require 的结果，必须保留 CommonJS 函数导出。
export = syncProject;
