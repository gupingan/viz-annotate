/**
 * Agent 侧固定英文的文本：工具回话、入参报错、回滚结果。
 *
 * 这些串有两个读者（模型上下文、日志面板），并且会随会话落盘。旧记录存的是当时写下
 * 的原文，切语言不会重写，所以这一层只用一种语言，日志才不会中英混排。界面控件文案
 * 仍走 i18n。
 *
 * 占位符 `{name}` 由参数表填，缺参数就填空串：宁可少一句，也不能把 `{count}` 打在日志里。
 */

const OUT = {
  unknownTool: 'No such tool: {name}',
  addedOn: 'Added {count} on {image}: {list}',
  addedNone: 'Nothing added: annotations is empty',
  boxFromTo: ', bbox ({ax}, {ay}) to ({bx}, {by})',
  pointCount: ', {count} points',
  keypointCount: ', {count} keypoints',
  unknownSetFields:
    'Unrecognized field names in set: {bad}. Patchable fields are {fields}; copy key names from what annotation_read returned',
  emptySet: 'set is empty, there is no field to change',
  expectMismatch:
    'expect does not match: {field} no longer holds that value (copy key names from what annotation_read returned). Current value: {current}',
  patched: 'Patched {id} on {image}: {set}',
  deleted: 'Deleted {id} on {image}',
  lockedFields:
    'Annotation {id} on {image} is locked. While it is locked only {allowed} can change, and this call asked for {refused}. Unlock it first or ask the user',
  labelAdded: 'Added label {name} (id {id})',
  labelAddedKeypoints: 'Added label {name} (id {id}) with {count} keypoint definitions',
  labelCreated: 'Created label {name} with {count} keypoint slot(s), numbered for now',
  labelCreatedEmpty:
    'Created label {name}, but it has no keypoint slots: add them in the keypoint panel before placing keypoints',
  labelGrown: 'Label {name} extended to {count} keypoint slot(s), new ones numbered for now',
  labelRenamed: 'Label {id} set to {name} / {color}',
  labelRenamedKeypoints:
    'Label {id} set to {name} / {color}, keypoint definitions replaced with {count}',
  labelDeletedWith: 'Deleted label {name} and the annotations under it',
  labelDeletedKept: 'Deleted label {name}; its annotations stay but lose the label',
  labelAddFailed: 'Adding the label failed, usually an invalid name or color',
  imageOpened: 'Switched to image {number}: {name}',
  imagesDeleted: 'Deleted {count} images and their annotation records: {list}',
  syncWrote: 'wrote {count}',
  syncOverwritten: 'overwrote {count}',
  syncUnchanged: 'unchanged {count}',
  syncRemoteChanged:
    '{count} files were changed on the server by another device and were not overwritten: {list}',
  syncErrors: '{count} errors: {list}',
  exported: 'Exported as {format}: {path}',
  routeModel: '{route}, model {value}',
  routeScript: '{route}, script {value}',
  notConfigured: '(not set)',
  predictRoute: 'Provider: {route}',
  predictNone: '{image}: nothing detected',
  predictAdded: '{image}: added {count}',
  predictFiltered: '{count} dropped by the result filter the user configured; leave them out',
  predictSkipped: 'Skipped {count} with invalid geometry',
  predictFailed: 'Errors: {list}',
  segmentNone: '{image}: no instance of {prompt}',
  segmentAdded: '{image}: added {count} for {prompt}',
  segmentUnusable: '{image}: found {count} for {prompt}, none could become annotations',
  segmentCount: '{image}: {count} instance(s) of {prompt}',
  segmentPack: 'Segmentation model pack: {value}',
  segmentTaskUnsupported:
    'This project is a {task} task with no fixed annotation shape. Segmentation results can only land in a detect / segment / obb / pose project',
  packNotConfigured:
    'No segmentation model pack is configured, so this tool cannot run. Read the coordinates off the image yourself and place them with annotation_add, or ask the user to register a model pack when exact masks are needed',
  denied: 'The user declined this change',
  askedDetail: 'This change needed a confirmation: {name}',
} as const;

const ARG = {
  noImage: 'No image given and none is open right now',
  noSuchImage:
    'No image named {name} in this project. Call image_list with a keyword first and copy the entry exactly as returned',
  targetsExclusive: 'Give either targets or annotations, not both',
  unknownLabelId: 'Unknown label_id: {id}. Read once first to get the label table',
  unknownLabelIdShort: 'Unknown label_id: {id}',
  noAnnotation: 'No annotation {id} on {image}. Read once first',
  cannotDelete: 'Cannot delete {id} on {image}: the annotation is either missing or locked',
  keypointNameRequired: 'Every keypoint in {what} needs a name',
  skeletonPair: 'skeleton entries must be pairs of integer indices',
  skeletonOutOfRange: 'skeleton index out of range: {a}-{b}, there are only {count} keypoints',
  nameEmpty: 'name cannot be empty',
  noSuchLabel: 'No such label: {id}. Read once first to get the label table',
  indexOutOfRange: 'Index out of range: {index}, there are {count} images',
  imageOrIndex: 'Give either an image filename or an index',
  imagesRequired: 'images must name at least one file',
  promptRequired: 'prompt is required: give a short noun phrase for what to find',
  noProject: 'No project is open',
  wantObject: '{what} must be an object',
  wantArray: '{what} must be an array',
  wantPointObject: '{what} must be {"x": number, "y": number}, not [x, y]',
  pointNeedsXY: '{what} needs numeric x and y',
  keypointNeedsXY: 'keypoints need numeric x and y',
  pointCountWrong:
    '{type} points must be {rule}, got {count}. Follow the annotation_type and points contract listed for {types}',
  typeUnknown: 'Unknown annotation_type "{type}". The supported types are {types}',
  typeNotForTask:
    'Project task {task} holds {types} annotations, not {type}. Never reshape another type to pass this check',
  keypointsWrongType: 'keypoints belong to pose annotations only, this one is {type}',
  keypointsOverDefs:
    'Label {label} has {defs} keypoint slot(s) but this call gave {count}. keypoints line up with keypoint_defs by index, so give at most {defs}, or add the missing definitions first',
  keypointDefsWrongTask:
    'keypoint_defs and skeleton belong to a pose project only, this one is {task}',
  labelNeedsKeypointDefs:
    'A label in a {task} project needs keypoint_defs: name every point of the object and let skeleton connect them',
  zeroArea:
    'The two diagonal corners of {type} enclose no area: ({ax}, {ay}) and ({bx}, {by}). Both axes need a span, and coordinates are original image pixels, not 0-1',
  'rule.diagonal': 'the two diagonal corners',
  'rule.one': 'a single point',
  'rule.twoEnds': 'the two endpoints',
  'rule.fourCorners': 'the four corners',
  'rule.threePlus': 'at least three vertices',
} as const;

const REVERT = {
  noSession: 'No session is open',
  noSnapshot: 'This session has no rollback point yet',
  noSuchSnapshot: 'No rollback point at {at}. Say which one by its exact time',
  done: 'Rolled back "{summary}": annotations on {count} image(s) are back to before the change. {left} rollback point(s) left',
  doneWithFiles:
    'Rolled back "{summary}": annotations on {count} image(s) are back to before the change ({list}). {left} rollback point(s) left',
} as const;

/** 日志里的并列项与分句分隔，固定英文排版 */
export const LIST_SEP = ', ';
export const CLAUSE_SEP = '; ';
export const SENTENCE_SEP = '. ';
/** `asObject(input, INPUT_WORD)` 里的字段名，报错文案按它说「哪一份入参」 */
export const INPUT_WORD = 'input';

/** 审计行里点名的权限档。会话记录会落盘，取值不能跟界面语言走 */
export const PERMISSION_LABEL: Record<string, string> = {
  readonly: 'View images and annotations',
  editAnnotations: 'Edit annotations',
  editLabels: 'Edit labels',
  revertChanges: 'Revert changes',
  deleteImages: 'Delete images',
  pushSync: 'Push sync',
};

type Table = Record<string, string>;

function fill(template: string | undefined, params?: Record<string, string | number>): string {
  if (!template) return '';
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in params ? String(params[key]) : '',
  );
}

/** `arg()` 的键，也给 `POINT_RULES.labelKey` 这类表驱动的地方用 */
export type ArgKey = keyof typeof ARG;

const outTable: Table = OUT;
const argTable: Table = ARG;
const revertTable: Table = REVERT;

/** 工具回给模型、同时显示在日志面板的那句 */
export function out(key: keyof typeof OUT, params?: Record<string, string | number>): string {
  return fill(outTable[key], params);
}

/** 入参不合法时的说明 */
export function arg(key: ArgKey, params?: Record<string, string | number>): string {
  return fill(argTable[key], params);
}

/** 回滚结果 */
export function revert(
  key: keyof typeof REVERT,
  params?: Record<string, string | number>,
): string {
  return fill(revertTable[key], params);
}
