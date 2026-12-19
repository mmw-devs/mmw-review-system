export type PullRequestKind = 'dev' | 'content' | null;
export type Membership = 'member' | 'nonmember' | 'unknown';

export interface Repository {
  owner: string;
  repo: string;
}

export interface PullRequestRef {
  ref: string;
  sha?: string;
  repo?: { full_name?: string } | null;
}

export interface PullRequest {
  number: number;
  state: string;
  user: { id: number; login?: string; type?: string };
  title: string;
  body: string | null;
  changed_files: number;
  head: PullRequestRef;
  base: PullRequestRef;
  node_id?: string;
  draft?: boolean;
  merged?: boolean;
}

export interface PullRequestFile {
  filename: string;
  previous_filename?: string;
  status?: string;
}

export interface Issue {
  number: number;
  state: string;
  pull_request?: unknown;
  node_id?: string;
  state_reason?: string | null;
  assignees?: { id?: number; login?: string }[] | null;
}

export interface Comment {
  id: number;
  body?: string;
  user?: { type?: string; login?: string };
}

export interface Branch {
  name: string;
  protected?: boolean;
  commit?: { sha?: string };
  lastCommitAt?: string;
}

export interface OpenPullRequest {
  head?: { ref?: string } | null;
}

export interface PullRequestCommit {
  sha?: string;
  parents?: unknown[] | null;
  commit?: { message?: string };
}

export interface PullRequestReview {
  id?: number;
  body?: string | null;
  state?: string;
  commit_id?: string | null;
  submitted_at?: string;
  user?: { id?: number; login?: string; type?: string };
}

export interface CreateCommitStatusParams extends Repository {
  sha: string;
  state: 'error' | 'failure' | 'pending' | 'success';
  context: string;
  description?: string;
  target_url?: string;
}

export interface CommitResponse {
  commit?: {
    committer?: { date?: string };
    author?: { date?: string };
  };
}

export interface RepositoryInfo {
  node_id?: string;
  default_branch?: string;
}

export interface PullRequestParams extends Repository {
  pull_number: number;
}

export interface ListPullsParams extends Repository {
  state?: string;
  per_page?: number;
  head?: string;
}

export interface ListBranchesParams extends Repository {
  per_page?: number;
}

export interface GetCommitParams extends Repository {
  ref: string;
}

export interface GetBranchParams extends Repository {
  branch: string;
}

export interface GetBlobParams extends Repository {
  file_sha: string;
}

export interface BlobResponse {
  content?: string;
  encoding?: string;
  size?: number;
}

export interface GetTreeParams extends Repository {
  tree_sha: string;
  recursive?: '1';
}

export interface GitTreeEntry {
  path?: string;
  type?: string;
  sha?: string;
  mode?: string;
}

export interface TreeResponse {
  tree?: GitTreeEntry[];
  truncated?: boolean;
}

export interface DeleteRefParams extends Repository {
  ref: string;
}

export interface UpdatePullParams extends PullRequestParams {
  state: 'open' | 'closed';
}

export interface CommentParams extends Repository {
  issue_number: number;
  body: string;
}

export interface ListCommentsParams extends Repository {
  issue_number: number;
  per_page?: number;
}

export interface UpdateCommentParams extends Repository {
  comment_id: number;
  body: string;
}

export interface DeleteCommentParams extends Repository {
  comment_id: number;
}

export interface GithubClient {
  rest: {
    pulls: {
      get(params: PullRequestParams): Promise<{ data: PullRequest }>;
      listFiles(params: PullRequestParams): Promise<unknown>;
      list(params: ListPullsParams): Promise<unknown>;
      listCommits(params: PullRequestParams & { per_page?: number }): Promise<unknown>;
      listReviews(params: PullRequestParams & { per_page?: number }): Promise<unknown>;
      update(params: UpdatePullParams): Promise<unknown>;
    };
    issues: {
      createComment(params: CommentParams): Promise<{ data: Comment }>;
      listComments(params: ListCommentsParams): Promise<unknown>;
      updateComment(params: UpdateCommentParams): Promise<unknown>;
      deleteComment(params: DeleteCommentParams): Promise<unknown>;
    };
    repos: {
      get(params: Repository): Promise<{ data: RepositoryInfo }>;
      listBranches(params: ListBranchesParams): Promise<unknown>;
      getCommit(params: GetCommitParams): Promise<{ data: CommitResponse }>;
      getBranch(params: GetBranchParams): Promise<{ data: Branch }>;
      createCommitStatus(params: CreateCommitStatusParams): Promise<unknown>;
    };
    git: {
      deleteRef(params: DeleteRefParams): Promise<unknown>;
      getBlob(params: GetBlobParams): Promise<{ data: BlobResponse }>;
      getTree(params: GetTreeParams): Promise<{ data: TreeResponse }>;
    };
  };
  paginate<T>(endpoint: unknown, params: Record<string, unknown>): Promise<T[]>;
  graphql<T = unknown>(query: string, variables: Record<string, unknown>): Promise<T>;
}

export interface Context {
  repo: Repository;
  eventName: string;
  payload: {
    pull_request?: PullRequest;
    issue?: Issue;
    repository?: { default_branch?: string };
  };
}

export type SummaryCell = string | { data: string; header?: boolean };
export type SummaryTableRow = SummaryCell[];

export interface Summary {
  addHeading(text: string, level?: number): Summary;
  addRaw(text: string): Summary;
  addTable(rows: SummaryTableRow[]): Summary;
  write(): Promise<Summary>;
}

export interface Core {
  setFailed(message: string): void;
  info(message: string): void;
  warning(message: string): void;
  summary: Summary;
}

export interface FetchResponse {
  status: number;
  json(): Promise<unknown>;
}

export type FetchImpl = (
  input: string,
  init: RequestInit,
) => Promise<FetchResponse>;
