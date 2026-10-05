import * as migration_20261005_183118_init from './20261005_183118_init';

export const migrations = [
  {
    up: migration_20261005_183118_init.up,
    down: migration_20261005_183118_init.down,
    name: '20261005_183118_init'
  },
];
