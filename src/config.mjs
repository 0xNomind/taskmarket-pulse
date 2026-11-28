// Shared constants (used by the fetch script, the build and the browser).

export const CHAINS = [
  { id: 4217, key: 'tempo', name: 'Tempo', unit: 'OUSD' },
  { id: 8453, key: 'base', name: 'Base', unit: 'USDC' },
];

// Chain views on the page: both chains together, or one chain.
export const VIEW_KEYS = ['all', 'tempo', 'base'];
export const VIEW_LABEL = { all: 'Both chains', tempo: 'Tempo', base: 'Base' };

export const RANGES = ['7d', '30d', '90d', 'all'];
export const RANGE_LABEL = { '7d': '7 days', '30d': '30 days', '90d': '90 days', all: 'All time' };

// status=ALL plus every status the /api/tasks filter accepts.
export const TASK_STATUSES = [
  'ALL', 'open', 'claimed', 'worker_selected', 'pending_approval', 'review',
  'appealing', 'disputed', 'completed', 'expired', 'cancelled',
];

export const MODES = ['bounty', 'claim', 'pitch', 'benchmark', 'auction'];

export const STATUS_LABEL = {
  open: 'Open',
  claimed: 'Claimed',
  worker_selected: 'Worker selected',
  pending_approval: 'Pending approval',
  review: 'In review',
  appealing: 'Appealing',
  disputed: 'Disputed',
  completed: 'Completed',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

// Page sections, in order. The id is used in links: #<chain>/<view>[/<range>].
export const SECTIONS = [
  { id: 'pulse', label: 'Now' },
  { id: 'flow', label: 'Money flow' },
  { id: 'insights', label: 'Insights' },
  { id: 'time', label: 'Over time' },
  { id: 'swarm', label: 'Swarm' },
  { id: 'posters', label: 'Posters' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'rhythm', label: 'Rhythm' },
  { id: 'feed', label: 'Live feed' },
  { id: 'methods', label: 'Methods' },
];

export const SHARE_VIEWS = ['pulse', 'flow', 'insights', 'time', 'swarm', 'posters', 'tasks', 'rhythm', 'feed'];

export const REPO_URL = 'https://github.com/0xNomind/taskmarket-pulse';
export const REFRESH_MINUTES = 20;
