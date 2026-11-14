import agentApi from './agent';
import projectApi from './project';
import imageApi from './image';
import exportApi from './export';
import predictApi from './predict';
import settingsApi from './settings';
import syncApi from './sync';

export const tauri = {
  ...agentApi,
  ...projectApi,
  ...imageApi,
  ...exportApi,
  ...predictApi,
  ...settingsApi,
  ...syncApi,
};

export default tauri;

export * from './agent';
export * from './export';
export * from './image';
export * from './predict';
export * from './project';
export * from './settings';
export * from './sync';
