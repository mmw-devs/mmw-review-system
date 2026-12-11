import type { Context, Core, GithubClient, Issue, PullRequest } from './types';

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
} as const;

type StatusKey = keyof typeof STATUS_IDS;

const STATUS_LABELS: Record<StatusKey, string> = {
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
const TRANSITIONS: Record<string, StatusKey> = {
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

interface Subject {
  kind: 'issue' | 'pr';
  number: number;
  nodeId: string;
}

function issueEvent(action: string | undefined, issue: Issue): string | null {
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

function pullRequestEvent(action: string | undefined, pr: PullRequest): string | null {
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

async function setStatus(
  github: GithubClient,
  itemId: string,
  optionId: string,
  fieldId: string = FIELDS.status,
): Promise<void> {
  await setField(github, itemId, fieldId, optionId);
}

interface SyncProjectOptions {
  github: GithubClient;
  context: Context;
  core: Core;
  /**
   * 显式事件名，供 promote 和 branch-policy 这类调用方使用；
   * 不传时按 webhook 的 action 和 PR/issue 状态推导。
   */
  event?: string;
}

async function syncProject({
  github,
  context,
  core,
  event,
}: SyncProjectOptions): Promise<void> {
  const { payload } = context;
  const action = (payload as { action?: string }).action;
  const pr = payload.pull_request;
  const issue = payload.issue;

  const subject: Subject | null = issue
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

  const eventName = event ?? (issue ? issueEvent(action, issue) : pullRequestEvent(action, pr!));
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
    const base = pr!.base.ref;
    if (base === 'lane/dev') {
      await setField(github, itemId, FIELDS.area, AREA.dev);
      await setField(github, itemId, FIELDS.lane, LANE.dev);
    } else if (base === 'lane/content') {
      await setField(github, itemId, FIELDS.area, AREA.content);
      await setField(github, itemId, FIELDS.lane, LANE.content);
    }
  }

  await setStatus(github, itemId, STATUS_IDS[statusKey]);
  core.info(
    `project-sync ${eventName} -> ${STATUS_LABELS[statusKey]}: ${subject.kind} #${subject.number}, item ${itemId}`,
  );
}

// 晋级和分支策略的工作流直接 require 这个函数；一致性用例还需要读事件表。
namespace syncProject {
  export const transitions = TRANSITIONS;
  export const statusLabels = STATUS_LABELS;
  export const statusIds = STATUS_IDS;
}

export = syncProject;
