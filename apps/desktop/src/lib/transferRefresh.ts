import type { TransferDone } from '@viz-annotate/types';

/**
 * 这次传输是否往当前项目的本地图片目录里落了新文件。
 *
 * 只有下载会改本地目录；上传是本地往云上推，取消或零成功也没有新文件。
 * 命中就该重读目录，否则图片列表要等用户手动刷新才看得到。
 */
export function arrivedLocalImages(done: TransferDone | undefined, projectId: string | undefined): boolean {
  return (
    !!done &&
    !!projectId &&
    done.projectId === projectId &&
    done.direction === 'download' &&
    done.done > 0
  );
}
