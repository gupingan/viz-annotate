import agentApi from './agent';
import projectApi from './project';
import imageApi from './image';
import exportApi from './export';
import modelpackApi from './modelpack';
import predictApi from './predict';
import segmentApi from './segment';
import settingsApi from './settings';
import syncApi from './sync';

export const tauri = {
  ...agentApi,
  ...projectApi,
  ...imageApi,
  ...exportApi,
  ...modelpackApi,
  ...predictApi,
  ...segmentApi,
  ...settingsApi,
  ...syncApi,
};

export default tauri;

export * from './agent';
export * from './export';
export * from './image';
export * from './modelpack';
export * from './predict';
export * from './project';
export * from './segment';
export * from './settings';
export * from './sync';
