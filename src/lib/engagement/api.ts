import { actOnQueueItem } from "@/lib/api/client";
import type { QueueActDtoAction } from "@/lib/api/model";

export {
  getMyEpisodeQueue as getMySubmissions,
  getEpisodeEngagementControls as getEngagementControls,
} from "@/lib/api/client";
export {
  getStudioQueue as getConsoleQueue,
  updateStudioEngagementControls as updateEngagementControls,
} from "@/lib/api/client";
export type {
  EpisodeEngagementControlsDto as EngagementControls,
  EpisodeQueueBudgetDto as SubmissionBudget,
  MyEpisodeQueueItemDto as MySubmission,
  MyEpisodeQueueResponseDto as MySubmissions,
  StudioQueueItemResponseDto as StudioQueueItem,
  StudioQueueResponseDto as StudioQueue,
  QueueActDtoAction as QueueAction,
} from "@/lib/api/model";

export const actOnSubmission = (id: string, action: QueueActDtoAction) => actOnQueueItem(id, { action });
