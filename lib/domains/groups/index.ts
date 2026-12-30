import type { DatabaseClient } from '../../persistence/database'
import { createGroupRepository } from './repositories/groupRepository'
import { makeGroupService } from './service'

export type { GroupMutationResult, GroupService } from './service'
export type { ConvertedGroup, ReleasedGroupRoadmap, ReleasedMembership } from './subgroupMaintenance'
export type { GroupRecord, GroupRepository, GroupUnitOfWork } from './ports'
export {
  GROUP_SCOPES,
  GroupDomainError,
  MAX_GROUP_DESCRIPTION_LENGTH,
  MAX_GROUP_NAME_LENGTH,
  type CreateGroupInput,
  type GroupActor,
  type GroupCourseAssignmentInput,
  type GroupCourseRef,
  type GroupDomainErrorCode,
  type GroupRoadmapAssignmentInput,
  type GroupRoadmapRef,
  type GroupScope,
  type GroupUserRef,
  type UpdateGroupInput,
  type UserGroupDetail
} from './types'
export { createGroupRepository, makeGroupService }

export function createGroupService(db: DatabaseClient) {
  return makeGroupService({
    groups: createGroupRepository(db),
    unitOfWork: {
      run: (work) => db.transaction((tx) => work({ groups: createGroupRepository(tx) }))
    }
  })
}
