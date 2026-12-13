export {
  pointToSegmentDistance,
  pointToSegmentProjection,
  pointInPolygon,
  pointToPolygonEdgeDistance,
  SegmentBVH,
  hitTestPolygon,
  computeAABB,
  hitTestRect,
  obbFromPoints,
  obbToPoints,
  obbCenter,
  minAreaRect,
  hitTestPoint,
  hitTestLine,
  angleBetween,
  type ObbParams,
} from './Geometry';

export {
  rgbaToHex,
  getAlpha,
  hexToRgba,
  colorWithAlpha,
  isLightColor,
  numberToColorKey,
  colorKeyToNumber,
} from './Color';

export { nextInstanceId, nextColorKey, _resetIdCounter } from './IdGenerator';
